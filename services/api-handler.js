import config from "../config.js";

const database = config.databaseDriver === "sqlite"
  ? (await import("./local-database-handler.js")).default
  : (await import("./api-remote-handler.js")).default;

export default database;
