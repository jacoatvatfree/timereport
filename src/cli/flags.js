import {
  getCurrentWeek,
  getLastWeek,
  getToday,
  getYesterday,
} from "../utils/dates.js";

// Distinct date-range modes selected by the current options.
// --this-week and --current-week are aliases for the same mode, so
// combining them is not a conflict.
function getSelectedDateModes(options) {
  const modes = [];

  if (options.yesterday) {
    modes.push({ id: "yesterday", flags: ["--yesterday"] });
  }

  if (options.today) {
    modes.push({ id: "today", flags: ["--today"] });
  }

  const thisWeekFlags = [];
  if (options.thisWeek) thisWeekFlags.push("--this-week");
  if (options.currentWeek) thisWeekFlags.push("--current-week");
  if (thisWeekFlags.length > 0) {
    modes.push({ id: "thisWeek", flags: thisWeekFlags });
  }

  if (options.lastWeek) {
    modes.push({ id: "lastWeek", flags: ["--last-week"] });
  }

  if (options.from || options.to) {
    modes.push({ id: "custom", flags: ["--from", "--to"] });
  }

  return modes;
}

export function validateDateFlags(options) {
  if ((options.from && !options.to) || (!options.from && options.to)) {
    throw new Error("--from and --to must be used together");
  }

  const modes = getSelectedDateModes(options);
  if (modes.length > 1) {
    const flags = modes.flatMap((mode) => mode.flags).join(", ");
    throw new Error(
      `Conflicting date flags: ${flags}. Use only one of --yesterday, --today, --this-week (or --current-week), --last-week, or --from/--to.`,
    );
  }
}

export function resolveDateRange(options) {
  validateDateFlags(options);

  if (options.yesterday) {
    return getYesterday();
  }

  if (options.today) {
    return getToday();
  }

  if (options.thisWeek || options.currentWeek) {
    return getCurrentWeek();
  }

  if (options.lastWeek) {
    return getLastWeek();
  }

  if (options.from && options.to) {
    return {
      startDate: options.from,
      endDate: options.to,
    };
  }

  // Default to current week
  return getCurrentWeek();
}
