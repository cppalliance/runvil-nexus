import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseSesCredentials } from "../../src/invitations/ses-csv.ts";

describe("SES SMTP CSV parser", () => {
  it("parses valid SES SMTP credentials with BOM, quotes, and CRLF", () => {
    const csv =
      '\uFEFF"User name","SMTP user name","SMTP password"\r\n"fixture","AAAAAAAAAAAAAAAAAAAA","secret-pass"\r\n';
    assert.deepEqual(parseSesCredentials(csv), {
      username: "AAAAAAAAAAAAAAAAAAAA",
      password: "secret-pass",
    });
  });

  it("rejects IAM access key exports and malformed CSVs", () => {
    assert.throws(
      () =>
        parseSesCredentials(
          "Access key ID,Secret access key\nAKIAIOSFODNN7EXAMPLE,wJalrXUtnFEMI",
        ),
      /SMTP credentials CSV from SES/,
    );
    assert.throws(() => parseSesCredentials("only-one-line"), /SES/);
  });
});
