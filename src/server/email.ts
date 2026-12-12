import nodemailer from 'nodemailer';
import type { TableStore } from './store.js';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface EmailService {
  readonly enabled: boolean;
  readonly mode: 'none' | 'test' | 'smtp';
  send(msg: EmailMessage): Promise<void>;
  getTestEmails(to?: string): EmailMessage[];
  listTestEmails(to?: string): Promise<EmailMessage[]>;
}

export interface EmailServiceOptions {
  provider?: string;
  smtpUrl?: string;
  emailFrom?: string;
  store?: TableStore;
}

export function createEmailService(options: EmailServiceOptions = {}): EmailService {
  const provider = (options.provider ?? process.env.EMAIL_PROVIDER ?? '').trim().toLowerCase();

  if (provider === 'test') {
    const sent: EmailMessage[] = [];
    const store = options.store;
    return {
      enabled: true,
      mode: 'test',
      async send(msg: EmailMessage): Promise<void> {
        const record: EmailMessage = {
          to: msg.to.trim().toLowerCase(),
          subject: msg.subject,
          text: msg.text,
        };
        sent.push(record);
        if (store) {
          await store.recordTestEmail(record);
        }
      },
      getTestEmails(to?: string): EmailMessage[] {
        if (!to) return [...sent];
        const norm = to.trim().toLowerCase();
        return sent.filter((m) => m.to === norm);
      },
      async listTestEmails(to?: string): Promise<EmailMessage[]> {
        if (store) {
          return store.listTestEmails(to);
        }
        if (!to) return [...sent];
        const norm = to.trim().toLowerCase();
        return sent.filter((m) => m.to === norm);
      },
    };
  }

  if (provider === 'smtp') {
    const smtpUrl = options.smtpUrl ?? process.env.SMTP_URL ?? '';
    const from = options.emailFrom ?? process.env.EMAIL_FROM ?? 'noreply@guandan.local';
    const transporter = nodemailer.createTransport(smtpUrl);
    return {
      enabled: true,
      mode: 'smtp',
      async send(msg: EmailMessage): Promise<void> {
        await transporter.sendMail({
          from,
          to: msg.to,
          subject: msg.subject,
          text: msg.text,
        });
      },
      getTestEmails(): EmailMessage[] {
        return [];
      },
      async listTestEmails(): Promise<EmailMessage[]> {
        return [];
      },
    };
  }

  return {
    enabled: false,
    mode: 'none',
    async send(): Promise<void> {},
    getTestEmails(): EmailMessage[] {
      return [];
    },
    async listTestEmails(): Promise<EmailMessage[]> {
      return [];
    },
  };
}
