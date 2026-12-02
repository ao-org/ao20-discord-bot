import { Client, Collection, GatewayIntentBits, REST, Routes } from 'discord.js';
import ping from './commands/ping.js';
import { registerReady } from './events/ready.js';
import { registerInteractionCreate } from './events/interactionCreate.js';
import { registerStaffNewsRelay } from './events/staffNewsRelay.js';
import type { Command } from './types/command.js';
import { getConfig } from './config.js';
import { ZabbixClient } from './services/zabbix.js';
import { AiClient } from './services/ai.js';
import { LogMonitor } from './services/logMonitor.js';
import { ReportMonitor } from './services/reportMonitor.js';
import { registerClientDiagnostics } from './events/clientDiagnostics.js';

const config = getConfig();
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

const commands = new Collection<string, Command>([[ping.data.name, ping]]);

const rest = new REST({ version: '10' }).setToken(config.discordToken);

await rest.put(Routes.applicationGuildCommands(config.clientId, config.guildId), {
  body: [ping.data.toJSON()],
});
console.log('Commands deployed.');
const monitor = new LogMonitor({
  client,
  zabbix: new ZabbixClient(config.zabbixUrl, config.zabbixToken, config.zabbixTimeoutMs),
  ai: new AiClient(config.aiUrl, config.aiToken, config.aiModel),
  itemId: config.zabbixItemId,
  channels: config.channels,
  intervalMs: config.pollIntervalMs,
  processExisting: config.processExisting,
});
const reportMonitor =
  config.reportsUsername && config.reportsPassword
    ? new ReportMonitor({
        client,
        url: config.reportsUrl,
        viewUrl: config.reportsViewUrl,
        username: config.reportsUsername,
        password: config.reportsPassword,
        channelId: config.reportsChannelId,
        intervalMs: config.reportsIntervalMs,
        timeoutMs: config.reportsTimeoutMs,
        stateFile: config.reportsStateFile,
      })
    : undefined;
if (!reportMonitor) {
  console.warn('Reporte de estadisticas desactivado: faltan BASIC_AUTH_ESTADISTICAS_USERNAME/PASSWORD.');
}

registerReady(client, () => {
  monitor.start();
  void reportMonitor?.start();
});
registerInteractionCreate(client, commands);
registerStaffNewsRelay(client, config.guildId, config.newsSourceChannelId);
registerClientDiagnostics(client);

await client.login(config.discordToken);
