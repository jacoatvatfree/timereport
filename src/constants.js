export const DEFAULTS = {
  GITHUB_ORG: "vatfree",
  SLACK_HUDDLES_PATH: "~/Downloads",
  COMMIT_DURATION_MINUTES: 30,
  DATE_FORMAT: "dd MMM yyyy, HH:mm",
  CONFIG_FILE: ".timrrc",
  ORCA_IDLE_GAP_MINUTES: 5,
  ORCA_MIN_SESSION_MINUTES: 15,
};

export const CONFIG_KEYS = {
  SLACK_USER_ID: "slackUserId",
  SLACK_HUDDLES_PATH: "slackHuddlesPath",
  GITHUB_ORG: "githubOrg",
  DEFAULT_SOURCES: "defaultSources",
  ORCA_DB_PATH: "orcaDbPath",
  ORCA_MEASURE: "orcaMeasure",
  ORCA_IDLE_GAP_MINUTES: "orcaIdleGapMinutes",
  ORCA_MIN_SESSION_MINUTES: "orcaMinSessionMinutes",
};

export const ENV_VARS = {
  SLACK_USER_ID: "SLACK_USER_ID",
  SLACK_HUDDLES_PATH: "SLACK_HUDDLES_PATH",
  GITHUB_ORG: "GITHUB_ORG",
  ORCA_DB_PATH: "ORCA_DB_PATH",
  ORCA_MEASURE: "ORCA_MEASURE",
};

export const ERRORS = {
  NO_GIT_EMAIL: "Could not get git user email. Run: git config user.email",
  NO_SLACK_USER_ID:
    "SLACK_USER_ID not configured. Run: timr config --set slackUserId=YOUR_ID",
  NO_GITHUB_ORG:
    "GitHub organization not configured. Run: timr config --set githubOrg=ORG_NAME",
  NO_SLACK_FILE: "No slack_huddles.json file found",
  INVALID_DATE_FORMAT: "Invalid date format. Use YYYY-MM-DD",
};
