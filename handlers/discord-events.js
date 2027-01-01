import { REST, Routes } from "discord.js";
import config from "../config.js";
import afkHandler from "./afk-handler.js";
import banManager from "./ban-manager.js";
import { reportError } from "./error-reporter.js";
import antiBadwordManager from "../plugins/antiBadwordManager.js";
import getCachedUser from "../services/user-cache.js";

function commandContext(source, message, command, plugin) {
  return {
    source,
    command: command || message.content?.slice(0, 1024),
    plugin,
    sender: message.author?.tag || message.author?.username,
    userId: message.author?.id,
    guildName: message.guild?.name,
    guildId: message.guildId,
    channelName: message.channel?.name,
    channelId: message.channelId,
  };
}

function logIncomingMessage(message) {
  const timestamp = new Date(
    message.createdTimestamp ?? Date.now(),
  ).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" });
  const location = message.guild
    ? `${message.guild.name}#${message.channel?.name ?? message.channelId}`
    : `DM#${message.channelId}`;
  const attachments = [...(message.attachments?.values() ?? [])]
    .map((attachment) => attachment.name || "attachment")
    .join(", ");
  const content = [
    message.content?.replace(/\s+/g, " ").trim(),
    attachments && `[attachments: ${attachments}]`,
  ]
    .filter(Boolean)
    .join(" | ");

  console.log(
    `[MESSAGE] ${timestamp} | ${location} | ${message.author?.tag || message.author?.username || "Unknown"} (${message.author?.id || "?"}) | ${JSON.stringify(content || "[no text or attachment]")}`,
  );
}

async function reportMessageFailure(
  client,
  error,
  context,
  message,
  failureState = { replySent: false },
) {
  await reportError(client, error, context);

  if (!message || failureState.replySent) return;
  failureState.replySent = true;
  // try {
  //   await message.reply(
  //     `**Server Error**\n\nMohon jangan di-spam ya. Error sudah dicatat. Silakan laporkan ke admin menggunakan perintah \`${config.prefix}lapor\` atau \`/lapor\`.`,
  //   );
  // } catch (replyError) {
  //   console.error("[ERROR REPORT] Failed to send the user-facing error:", replyError);
  // }
}

async function registerSlashCommands(client) {
  const commandData = [];
  const commandNames = new Set();

  for (const plugin of client.plugins) {
    const dataItems = Array.isArray(plugin.data)
      ? plugin.data
      : plugin.data
        ? [plugin.data]
        : [];

    for (const data of dataItems) {
      if (!data?.name || commandNames.has(data.name)) continue;
      if (typeof data.toJSON !== "function") {
        console.warn(`[SLASH] Skipping /${data.name}: data has no toJSON().`);
        continue;
      }

      commandData.push(data.toJSON());
      commandNames.add(data.name);
    }
  }

  const rest = new REST({ version: "10" }).setToken(config.token);
  const route = config.guildID
    ? Routes.applicationGuildCommands(client.user.id, config.guildID)
    : Routes.applicationCommands(client.user.id);

  try {
    await rest.put(route, { body: commandData });
    console.log(
      `[SLASH] Registered ${commandData.length} commands${config.guildID ? ` for guild ${config.guildID}` : " globally"}.`,
    );
  } catch (error) {
    if (error.code === 50001) {
      console.error(
        'Discord denied command registration. Re-invite the bot with both "bot" and "applications.commands" scopes.',
      );
    }
    await reportError(client, error, { source: "slash command registration" });
  }
}

async function handleReady(client) {
  banManager.loadBans();
  antiBadwordManager.loadConfig();

  console.log(
    `Logged in as ${client.user.tag} at ${new Date().toLocaleString("id-ID", {
      timeZone: "Asia/Jakarta",
    })}`,
  );
  client.user.setPresence({
    activities: [{ name: "/menu", type: 1 }],
    status: "online",
  });

  if (client.pluginLoadErrors.length) {
    console.error(
      `[PLUGIN] ${client.pluginLoadErrors.length} plugin(s) failed to load.`,
    );
    for (const pluginError of client.pluginLoadErrors) {
      await reportError(client, pluginError.error, {
        source: `plugin load: ${pluginError.source}`,
      });
    }
  }

  await registerSlashCommands(client);

}

export function registerDiscordEvents(client) {
  client.on("messageCreate", async (message) => {
    if (message.author.bot) return;
    logIncomingMessage(message);
    if (!message.guild) return;

    const baseContext = commandContext("message processing", message);
    const failureState = {};
    try {
      try {
        await afkHandler.handleMessage(message, client);
      } catch (error) {
        await reportMessageFailure(
          client,
          error,
          commandContext(
            "AFK handler",
            message,
            undefined,
            "handlers/afk-handler.js",
          ),
          message,
          failureState,
        );
      }

      const hasPrefix = config.prefix && message.content.startsWith(config.prefix);
      const args = hasPrefix
        ? message.content
            .slice(config.prefix.length)
            .trim()
            .split(/\s+/)
            .filter(Boolean)
        : [];
      const commandName = args[0]?.toLowerCase();
      const command = commandName
        ? client.prefixCommands.get(commandName)
        : undefined;

      if (command?.prefix !== "lapor") {
        await getCachedUser(message.author.id, message.author.username);
      }

      for (const { handler, source } of client.messageHandlers) {
        try {
          await handler(message, client);
        } catch (error) {
          await reportMessageFailure(
            client,
            error,
            commandContext("message handler", message, undefined, source),
            message,
            failureState,
          );
        }
      }

      for (const { handler, source } of client.autoHandlers) {
        try {
          await handler(message, client);
        } catch (error) {
          await reportMessageFailure(
            client,
            error,
            commandContext("auto handler", message, undefined, source),
            message,
            failureState,
          );
        }
      }

      if (!hasPrefix || !commandName) return;
      args.shift();
      if (!commandName) return;

      if (!command) return;

      try {
        await command.execute(message, args, client);
      } catch (error) {
        await reportMessageFailure(
          client,
          error,
          commandContext(
            "prefix command",
            message,
            message.content,
            client.prefixCommandSources.get(commandName),
          ),
          message,
          failureState,
        );
      }
    } catch (error) {
      await reportMessageFailure(
        client,
        error,
        baseContext,
        message,
        failureState,
      );
    }
  });

  client.on("interactionCreate", async (interaction) => {
    if (!interaction.isChatInputCommand()) return;

    const command = client.slashCommands.get(interaction.commandName);
    if (!command) return;

    const context = {
      source: "slash command",
      command: `/${interaction.commandName}`,
      plugin: client.slashCommandSources.get(interaction.commandName),
      sender: interaction.user.tag || interaction.user.username,
      userId: interaction.user.id,
      guildName: interaction.guild?.name,
      guildId: interaction.guildId,
      channelName: interaction.channel?.name,
      channelId: interaction.channelId,
    };

    try {
      if (interaction.commandName !== "lapor") {
        await getCachedUser(interaction.user.id, interaction.user.username);
      }
      await command.execute(interaction, client);
    } catch (error) {
      await reportError(client, error, context);
      try {
        const response = {
          content: `**Server Error**\n\nMohon jangan di-spam ya. Error sudah dicatat. Silakan laporkan ke admin menggunakan perintah \`${config.prefix}lapor\` atau \`/lapor\`.`,
          ephemeral: true,
        };
        if (interaction.deferred || interaction.replied) {
          await interaction.editReply(response);
        } else {
          await interaction.reply(response);
        }
      } catch (replyError) {
        console.error("[ERROR REPORT] Failed to respond to interaction:", replyError);
      }
    }
  });

  client.once("clientReady", () => {
    void handleReady(client).catch((error) =>
      reportError(client, error, { source: "client startup" }),
    );
  });

  client.on("error", (error) =>
    reportError(client, error, { source: "Discord client" }),
  );
}

export default registerDiscordEvents;
