import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { EmbedBuilder, type Client } from 'discord.js';

const FIELD_VALUE_MAX = 1024;
const TITLE_MAX = 256;
const GOLD_TITLE = 'Oro total del mundo (no incluye valor de items)';

const COLOR_GOLD = 0x3f0e3e;
const COLOR_CHAR_OK = 0xc9ea10;
const COLOR_CHAR_ERROR = 0xf91d09;
const COLOR_ACCOUNT = 0xf44ede;

type ReportEntry = Record<string, unknown>;

interface ReportData {
  Gold?: unknown;
  DBData?: { StartDB?: string; EndDB?: string };
  Reports?: Record<string, ReportEntry> | string;
  AccountReports?: Record<string, ReportEntry> | string;
}

export interface ReportMonitorOptions {
  client: Client;
  url: string;
  viewUrl: string;
  username: string;
  password: string;
  channelId: string;
  intervalMs: number;
  timeoutMs: number;
  stateFile: string;
}

function toFieldValue(value: unknown, fallback: string): string {
  if (value === undefined || value === null || value === '') return fallback;
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return text.length > FIELD_VALUE_MAX ? `${text.slice(0, FIELD_VALUE_MAX - 3)}...` : text;
}

function entriesOf(section: ReportData['Reports']): [string, ReportEntry][] {
  return section && typeof section === 'object' ? Object.entries(section) : [];
}

export class ReportMonitor {
  private timer?: NodeJS.Timeout;
  private running = false;
  private lastHash?: string;
  private pendingHash?: string;
  private sentEmbeds = 0;

  constructor(private readonly options: ReportMonitorOptions) {}

  async start(): Promise<void> {
    this.lastHash = await this.loadHash();
    await this.tick();
    this.timer = setInterval(() => void this.tick(), this.options.intervalMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const raw = await this.fetchRaw();
      const hash = createHash('sha256').update(raw).digest('hex');
      if (hash === this.lastHash) return;
      if (hash !== this.pendingHash) {
        this.pendingHash = hash;
        this.sentEmbeds = 0;
      }
      await this.publish(JSON.parse(raw) as ReportData);
      this.lastHash = hash;
      await writeFile(this.options.stateFile, hash, 'utf8');
    } catch (error) {
      console.error('[reportMonitor]', error);
    } finally {
      this.running = false;
    }
  }

  private async fetchRaw(): Promise<string> {
    const auth = Buffer.from(`${this.options.username}:${this.options.password}`).toString('base64');
    const response = await fetch(this.options.url, {
      headers: { Authorization: `Basic ${auth}` },
      signal: AbortSignal.timeout(this.options.timeoutMs),
    });
    if (!response.ok) throw new Error(`reports.php respondio ${response.status}`);
    return response.text();
  }

  private async loadHash(): Promise<string | undefined> {
    try {
      return (await readFile(this.options.stateFile, 'utf8')).trim() || undefined;
    } catch {
      return undefined;
    }
  }

  private async publish(data: ReportData): Promise<void> {
    const channel = await this.options.client.channels.fetch(this.options.channelId);
    if (!channel?.isSendable()) throw new Error(`No se puede enviar al canal ${this.options.channelId}`);

    const footer = `${data.DBData?.EndDB ?? '?'} - ${data.DBData?.StartDB ?? '?'}`;
    const base = () =>
      new EmbedBuilder().setURL(this.options.viewUrl).setTimestamp().setFooter({ text: footer });

    const embeds: EmbedBuilder[] = [
      base()
        .setColor(COLOR_GOLD)
        .setTitle(GOLD_TITLE)
        .addFields({ name: 'Inflacion', value: toFieldValue(data.Gold, 'Sin datos') }),
    ];

    for (const [user, report] of entriesOf(data.Reports)) {
      embeds.push(
        base()
          .setColor(report.Errors ? COLOR_CHAR_ERROR : COLOR_CHAR_OK)
          .setTitle(user.slice(0, TITLE_MAX))
          .addFields(
            { name: 'AccId', value: toFieldValue(report.AccID, '-'), inline: true },
            { name: 'BaseLevel', value: toFieldValue(report.BaseLevel, '-'), inline: true },
            { name: 'CharID', value: toFieldValue(report.CharID, '-'), inline: true },
            { name: 'Warnings', value: toFieldValue(report.Warnings, 'No hay warnings') },
            { name: 'Errors', value: toFieldValue(report.Errors, 'No hay errores') },
          ),
      );
    }

    for (const [, account] of entriesOf(data.AccountReports)) {
      embeds.push(
        base()
          .setColor(COLOR_ACCOUNT)
          .setTitle(`Cuenta ID: ${toFieldValue(account.AccID, '?')}`.slice(0, TITLE_MAX))
          .addFields(
            { name: 'Warnings', value: toFieldValue(account.Warnings, 'No hay warnings') },
            { name: 'Errors', value: toFieldValue(account.Errors, 'No hay errores') },
          ),
      );
    }

    // Uno por mensaje: varios embeds juntos pueden superar el límite de 6000 caracteres por mensaje.
    for (const embed of embeds.slice(this.sentEmbeds)) {
      await channel.send({ embeds: [embed] });
      this.sentEmbeds++;
    }
  }
}