import { verifyKey } from "discord-interactions";

export async function verifyDiscordInteractionSignature(input: {
  rawBody: string;
  signature: string | null;
  timestamp: string | null;
  publicKey: string | null | undefined;
}): Promise<boolean> {
  if (!input.signature || !input.timestamp || !input.publicKey) {
    return false;
  }

  try {
    return await verifyKey(
      input.rawBody,
      input.signature,
      input.timestamp,
      input.publicKey.trim(),
    );
  } catch {
    return false;
  }
}
