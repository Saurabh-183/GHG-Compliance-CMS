import nodemailer from "nodemailer";

const transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST as string,
    port: Number(process.env.SMTP_PORT || 587),
    secure: process.env.SMTP_SECURE === "true",
    auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
    },
});


async function sendMail(email: string) {

    const mail = await transport.sendMail({
        to: email,
        from: "support@carboncrunch.in",
        subject: 'Welcome to Carbon Crunch',
        text: 'Hello from Carbon Crunch. Your account has been created successfully.',
        html: '<h2>Welcome to Carbon Crunch!</h2><p>Your account has been created successfully.</p>',
        signal: AbortSignal.timeout(30_000)
    });
    console.log(mail.messageId);
    return mail;
};

export default sendMail;

