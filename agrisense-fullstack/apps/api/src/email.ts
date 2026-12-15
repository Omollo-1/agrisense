import nodemailer from "nodemailer";
import type { Config } from "./config";

export interface VerificationEmailSender {
  sendVerificationCode(email: string, code: string): Promise<void>;
}

export class SmtpEmailSender implements VerificationEmailSender {
  constructor(private readonly cfg: Config) {}

  async sendVerificationCode(email: string, code: string): Promise<void> {
    if (!this.cfg.SMTP_HOST || !this.cfg.SMTP_FROM) {
      throw new Error("SMTP is not configured. Set SMTP_HOST and SMTP_FROM to send verification emails.");
    }

    const transporter = nodemailer.createTransport({
      host: this.cfg.SMTP_HOST,
      port: this.cfg.SMTP_PORT,
      secure: this.cfg.SMTP_SECURE,
      ...(this.cfg.SMTP_USER
        ? { auth: { user: this.cfg.SMTP_USER, pass: this.cfg.SMTP_PASSWORD } }
        : {}),
    });

    await transporter.sendMail({
      from: this.cfg.SMTP_FROM,
      to: email,
      subject: "Your AgriSense verification code",
      text: `Your AgriSense verification code is ${code}. It expires in 10 minutes. If you did not request this, you can ignore this email.`,
      html: `<p>Your AgriSense verification code is:</p><p style="font-size:28px;font-weight:700;letter-spacing:8px">${code}</p><p>This code expires in 10 minutes. If you did not request this, you can ignore this email.</p>`,
    });
  }
}
