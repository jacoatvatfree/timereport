import fsSync from "fs";
import os from "os";
import path from "path";
import { verbose, warn, info } from "../utils/logger.js";
import { parseDate, dateToTimestamp } from "../utils/dates.js";
import { mergeOverlappingSessions } from "../utils/sessions.js";
import { DEFAULTS } from "../constants.js";

/**
 * Orca agent sessions as a time source.
 *
 * Reads the local Orca session store and turns agent turns into work sessions.
 * Two measures are available per turn:
 *
 *   - span    : turn start -> turn end. Includes idle time where the agent sat
 *               waiting for input. Overstates effort by roughly 2-3x.
 *   - active  : the parts of a turn where the agent was actually doing
 *               something, i.e. gaps between observed activity are dropped.
 *
 * Active is the default because a timesheet should reflect work done, not
 * elapsed wall clock. Set `orcaMeasure` to "span" to bill elapsed time instead.
 *
 * Each reported entry is at least `orcaMinSessionMinutes` long (default 15):
 * shorter windows keep their start time and have their end extended, capped
 * at the end of the reporting range. Windows under one minute are dropped
 * instead of being padded up. After padding, overlapping entries for the
 * same conversation are merged into one; entries for different
 * conversations may still overlap each other.
 */

// Windows shorter than this are activity blips, not work sessions, and are
// dropped rather than padded up to the minimum entry length.
const MIN_WINDOW_MS = 60 * 1000;

const DB_NAME = "agent-session-domain.db";

export async function fetchOrcaData(startDate, endDate, config = {}) {
  const dbPath = resolveDbPath(config);
  if (!dbPath) {
    info("Orca session store not found. Skipping Orca agent sessions.");
    return [];
  }

  const measure = config.orcaMeasure === "span" ? "span" : "active";
  const gapMinutes = Number(config.orcaIdleGapMinutes) > 0
    ? Number(config.orcaIdleGapMinutes)
    : DEFAULTS.ORCA_IDLE_GAP_MINUTES;
  const minMinutes = Number(config.orcaMinSessionMinutes) >= 0
    ? Number(config.orcaMinSessionMinutes)
    : DEFAULTS.ORCA_MIN_SESSION_MINUTES;
  const padMs = minMinutes * 60 * 1000;

  verbose(
    `Reading Orca sessions from ${dbPath} (measure=${measure}, minEntryMinutes=${minMinutes})`,
  );

  const { DatabaseSync } = await import("node:sqlite");
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
  } catch (err) {
    warn(`Could not open Orca session store: ${err.message}`);
    return [];
  }

  try {
    const sessions = readSessions(db);
    verbose(`Found ${sessions.length} Orca sessions in the store`);

    const startDt = parseDate(startDate);
    const endDt = parseDate(endDate);
    endDt.setHours(23, 59, 59, 999);
    const rangeStart = startDt.getTime();
    const rangeEnd = endDt.getTime();

    const byTask = new Map();

    for (const session of sessions) {
      const windows = sessionWindows(session, {
        measure,
        gapMs: gapMinutes * 60 * 1000,
        rangeStart,
        rangeEnd,
      });

      const usable = windows.filter((w) => w.end - w.start >= MIN_WINDOW_MS);
      if (usable.length === 0) continue;

      const name = taskName(session);
      if (!byTask.has(name)) {
        byTask.set(name, { name, sessions: [], sort_timestamp: 0 });
      }
      const task = byTask.get(name);

      for (const window of usable) {
        // Pad short entries up to the minimum length by extending the end
        // (start unchanged), without crossing the reporting range end.
        let end = window.end;
        if (padMs > 0) {
          end = Math.max(
            window.start,
            Math.min(Math.max(end, window.start + padMs), rangeEnd),
          );
        }
        task.sessions.push({
          start: dateToTimestamp(new Date(window.start)),
          end: dateToTimestamp(new Date(end)),
        });
      }
      task.sort_timestamp = Math.min(
        task.sort_timestamp || Infinity,
        dateToTimestamp(new Date(usable[0].start)),
      );
    }

    // Padding can make entries of the same conversation overlap; merge
    // those. Different conversations stay separate tasks and may overlap.
    for (const task of byTask.values()) {
      task.sessions = mergeOverlappingSessions(task.sessions);
    }

    const tasks = [...byTask.values()];
    verbose(`Produced ${tasks.length} Orca tasks`);

    return tasks;
  } catch (err) {
    warn(`Orca session read failed: ${err.message}`);
    return [];
  } finally {
    try {
      db.close();
    } catch {
      // Nothing useful to do if the handle is already closed.
    }
  }
}

/**
 * Read sessions and their turns from the Orca session store.
 * Sessions without a turn are skipped; the journal is the source of truth for time.
 */
function readSessions(db) {
  const sessionRows = db
    .prepare(
      `SELECT session_id, record_json
       FROM agent_session_records`,
    )
    .all();

  const metadata = new Map();
  for (const row of sessionRows) {
    let record;
    try {
      record = JSON.parse(row.record_json);
    } catch {
      continue;
    }
    metadata.set(row.session_id, {
      conversationName: record.conversationName || null,
      workspaceId: (record.location && record.location.workspaceId) || null,
    });
  }

  const turnRows = db
    .prepare(
      `SELECT session_id,
              json_extract(payload_json, '$.body.startedAt')   AS started,
              json_extract(payload_json, '$.body.completedAt') AS completed,
              json_extract(payload_json, '$.body.state')       AS state
       FROM journal_items
       WHERE kind = 'turn'
         AND json_extract(payload_json, '$.body.startedAt') IS NOT NULL
         AND json_extract(payload_json, '$.body.completedAt') IS NOT NULL`,
    )
    .all();

  const activityRows = db
    .prepare(
      `SELECT session_id, observed_at
       FROM (
         SELECT session_id,
                json_extract(payload_json, '$.observedAt') AS observed_at
         FROM journal_items
         WHERE json_extract(payload_json, '$.observedAt') IS NOT NULL
       )
       ORDER BY session_id, observed_at`,
    )
    .all();

  const activity = new Map();
  for (const row of activityRows) {
    if (!activity.has(row.session_id)) activity.set(row.session_id, []);
    activity.get(row.session_id).push(row.observed_at);
  }

  const sessions = [];
  for (const row of turnRows) {
    const meta = metadata.get(row.session_id) || {};
    const started = Number(row.started);
    const completed = Number(row.completed);
    if (!started || !completed || completed <= started) continue;

    let session = sessions.find((s) => s.sessionId === row.session_id);
    if (!session) {
      session = {
        sessionId: row.session_id,
        conversationName: meta.conversationName || null,
        workspaceId: meta.workspaceId || null,
        turns: [],
        activity: activity.get(row.session_id) || [],
      };
      sessions.push(session);
    }
    session.turns.push({ started, completed, state: row.state });
  }

  return sessions;
}

/**
 * Turn a session into work windows.
 *
 * "span" measures each turn end to end. "active" splits a turn into the parts
 * covered by observed activity, dropping idle stretches longer than gapMs.
 */
function sessionWindows(session, { measure, gapMs, rangeStart, rangeEnd }) {
  const windows = [];

  for (const turn of session.turns) {
    if (turn.completed < rangeStart || turn.started > rangeEnd) continue;

    if (measure === "span") {
      windows.push({ start: turn.started, end: turn.completed });
      continue;
    }

    const points = session.activity
      .filter((ts) => ts >= turn.started && ts <= turn.completed)
      .sort((a, b) => a - b);

    // The turn end counts as an activity point so a turn that ran to
    // completion still contributes its final stretch.
    const all = [...points, turn.completed];

    let runStart = null;
    let runEnd = null;
    for (const point of all) {
      if (runStart === null) {
        runStart = point;
        runEnd = point;
      } else if (point - runEnd <= gapMs) {
        runEnd = point;
      } else {
        if (runEnd > runStart) windows.push({ start: runStart, end: runEnd });
        runStart = point;
        runEnd = point;
      }
    }
    if (runStart !== null && runEnd > runStart) {
      windows.push({ start: runStart, end: runEnd });
    }
  }

  return windows.sort((a, b) => a.start - b.start);
}

/**
 * Build the task name: the conversation name plus a tag for the project,
 * matching the "#tag" convention the other sources use.
 */
function taskName(session) {
  const base = (session.conversationName || "").trim() || "Orca agent session";
  const tag = projectTag(session.workspaceId);
  return tag ? `${base} #${tag}` : base;
}

/**
 * Derive a project tag from the workspace path.
 *
 * Two shapes matter:
 *   /Users/jaco/Projects/lumeire                  -> lumeire
 *   /Users/jaco/orca/workspaces/padeuce/pt-209-x   -> padeuce
 *
 * A worktree path ends in the branch name, so the segment above it is the
 * project. The tag keeps sessions from different repos apart in the report.
 */
function projectTag(workspaceId) {
  if (!workspaceId) return null;

  const raw = String(workspaceId);
  const pathPart = raw.includes("::") ? raw.split("::").pop() : raw;
  if (!pathPart || pathPart.startsWith("folder:")) return null;

  const segments = pathPart.split("/").filter(Boolean);
  if (segments.length === 0) return null;

  const workspaceIndex = segments.lastIndexOf("workspaces");
  if (workspaceIndex >= 0 && segments.length > workspaceIndex + 1) {
    return sanitize(segments[workspaceIndex + 1]);
  }

  return sanitize(segments[segments.length - 1]);
}

function sanitize(value) {
  return String(value)
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

/**
 * Locate the Orca session store. The database lives in the platform's
 * application-support directory.
 */
function resolveDbPath(config) {
  if (config.orcaDbPath) {
    return config.orcaDbPath.replace(/^~/, os.homedir());
  }

  const home = os.homedir();
  const candidates = [
    path.join(
      home,
      "Library",
      "Application Support",
      "Orca",
      DB_NAME,
    ),
    path.join(home, ".local", "share", "Orca", DB_NAME),
    path.join(home, ".config", "Orca", DB_NAME),
  ];

  return candidates.find((candidate) => fsSync.existsSync(candidate)) || null;
}
