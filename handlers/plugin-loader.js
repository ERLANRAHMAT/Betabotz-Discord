import { readdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import pluginFolders from "../pluginFolders.config.js";

function registerPrefix(client, name, command, source) {
  const normalizedName = name.trim().toLowerCase();
  if (!normalizedName) return;

  if (client.prefixCommands.has(normalizedName)) {
    console.warn(
      `[PLUGIN] "${normalizedName}" from ${source} replaces an existing command or alias.`,
    );
  }
  client.prefixCommands.set(normalizedName, command);
  client.prefixCommandSources.set(normalizedName, source);
}

function registerSlash(client, plugin, source) {
  if (!plugin.data || typeof plugin.execute !== "function") return;

  const commands = Array.isArray(plugin.data) ? plugin.data : [plugin.data];
  for (const commandData of commands) {
    if (!commandData?.name) continue;

    if (client.slashCommands.has(commandData.name)) {
      console.warn(
        `[PLUGIN] Slash command "/${commandData.name}" from ${source} replaces an existing command.`,
      );
    }
    client.slashCommands.set(commandData.name, plugin);
    client.slashCommandSources.set(commandData.name, source);
  }
}

function registerPlugin(client, plugin, source) {
  if (!plugin || typeof plugin !== "object") {
    throw new TypeError(`${source} must have a default-exported plugin object.`);
  }

  client.plugins.add(plugin);

  if (plugin.prefix && typeof plugin.execute === "function") {
    registerPrefix(client, plugin.prefix, plugin, source);
    for (const alias of Array.isArray(plugin.aliases) ? plugin.aliases : []) {
      if (typeof alias === "string") {
        registerPrefix(client, alias, plugin, source);
      }
    }
  }

  for (const [name, subCommand] of Object.entries(plugin.subCommands ?? {})) {
    if (typeof subCommand?.handler !== "function") continue;

    const command = { category: plugin.category, execute: subCommand.handler };
    registerPrefix(client, name, command, source);
    for (const alias of Array.isArray(subCommand.aliases)
      ? subCommand.aliases
      : []) {
      if (typeof alias === "string") {
        registerPrefix(client, alias, command, source);
      }
    }
  }

  registerSlash(client, plugin, source);

  if (typeof plugin.handleMessage === "function") {
    client.messageHandlers.push({
      handler: plugin.handleMessage,
      source,
    });
  }
  if (typeof plugin.handleAuto === "function") {
    client.autoHandlers.push({
      handler: plugin.handleAuto,
      source,
    });
  }
}

async function getPluginFiles(pluginsDirectory) {
  const files = [];
  const rootEntries = await readdir(pluginsDirectory, { withFileTypes: true });

  for (const entry of rootEntries) {
    if (entry.isFile() && entry.name.endsWith(".js")) {
      files.push({
        path: path.join(pluginsDirectory, entry.name),
        source: `plugins/${entry.name}`,
      });
    }
  }

  for (const folder of pluginFolders) {
    const folderPath = path.join(pluginsDirectory, folder);
    let entries;
    try {
      entries = await readdir(folderPath, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") {
        console.warn(`[PLUGIN] Directory plugins/${folder} does not exist.`);
        continue;
      }
      throw error;
    }

    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith(".js")) {
        files.push({
          path: path.join(folderPath, entry.name),
          source: `plugins/${folder}/${entry.name}`,
        });
      }
    }
  }

  return files.sort((first, second) => first.source.localeCompare(second.source));
}

export async function loadPlugins(client) {
  client.messageHandlers = [];
  client.autoHandlers = [];
  client.prefixCommands = new Map();
  client.prefixCommandSources = new Map();
  client.slashCommands = new Map();
  client.slashCommandSources = new Map();
  client.plugins = new Set();
  client.pluginLoadErrors = [];

  const pluginsDirectory = path.resolve(import.meta.dirname, "../plugins");
  const files = await getPluginFiles(pluginsDirectory);

  for (const { path: filePath, source } of files) {
    try {
      const importedPlugin = await import(pathToFileURL(filePath).href);
      if (importedPlugin.default === undefined) {
        console.warn(`[PLUGIN] Skipped ${source}: no default plugin export.`);
        continue;
      }
      registerPlugin(client, importedPlugin.default, source);
      console.log(`[PLUGIN] Loaded ${source}`);
    } catch (error) {
      client.pluginLoadErrors.push({ source, error });
      console.error(`[PLUGIN] Failed to load ${source}:`, error);
    }
  }

  console.log(
    `[PLUGIN] Registered ${client.prefixCommands.size} prefix commands/aliases, ${client.slashCommands.size} slash commands, ${client.messageHandlers.length} message handlers, and ${client.autoHandlers.length} auto handlers.`,
  );
}

export default loadPlugins;
