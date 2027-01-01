// Scope: Parse and validate Amazon SES SMTP credentials CSV exports independent of the DOM.
// Excludes: Rendering the mail setup dialog and submitting SMTP settings belong to invitations/mail.

export interface SesCredentials {
  username: string;
  password: string;
}

export function parseSesCredentials(contents: string): SesCredentials {
  // AWS SMTP fields contain no commas or escaped quotes. Reject other exports.
  const rows = contents
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split(",").map((s) => s.trim().replace(/^"|"$/g, "")));
  const header = (rows[0] ?? []).map((s) =>
    s.toLowerCase().replace(/[ _-]/g, ""),
  );
  const username = rows[1]?.[header.indexOf("smtpusername")];
  const password = rows[1]?.[header.indexOf("smtppassword")];
  if (
    rows.length !== 2 ||
    !username ||
    !password ||
    !/^\w{20}$/.test(username)
  ) {
    throw new Error(
      "Choose the SMTP credentials CSV from SES. AWS access keys and console passwords cannot be imported.",
    );
  }
  return { username, password };
}
