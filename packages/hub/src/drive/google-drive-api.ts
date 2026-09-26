import { Readable } from "node:stream"
import type { OAuth2Client } from "google-auth-library"
import { drive, type drive_v3 } from "@googleapis/drive"
import type { DriveApi, DriveFile, DriveFileQuery } from "./drive-api"

async function streamToUint8Array(stream: Readable): Promise<Uint8Array> {
  const chunks: Buffer[] = []
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array))
  }
  return new Uint8Array(Buffer.concat(chunks))
}

function escapeQueryValue(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")
}

// Turns the project's own `DriveFileQuery` shape into the real Drive `q`
// string (Part 3.2 of the brief). This is the only place in the codebase
// that needs to know Drive's query syntax exists.
function buildQuery(query: DriveFileQuery): string {
  const clauses = Object.entries(query.appProperties).map(
    ([key, value]) => `appProperties has { key='${escapeQueryValue(key)}' and value='${escapeQueryValue(value)}' }`
  )
  return ["trashed=false", ...clauses].join(" and ")
}

function requireField<T>(value: T | null | undefined, field: string): T {
  if (value === null || value === undefined) {
    throw new Error(`Drive response is missing the "${field}" field.`)
  }
  return value
}

// The real Drive `appDataFolder` writer (Part 4.1 of the brief). Every
// method is a direct translation to one `@googleapis/drive` `drive_v3.Drive`
// call, with no retry logic of its own: `DriveRoomStore` always wraps its
// injected `DriveApi` in `withRetryingDriveApi`, so retry lives in exactly
// one place regardless of which `DriveApi` implementation runs underneath.
//
// Not verified against a real Google account, because this round has
// none. Every call shape here follows the installed `googleapis@180.0.0`
// and `google-auth-library@11.0.2` `.d.ts` files read during this round,
// but no request from this class has ever actually reached Google's
// servers.
//
// Unit 23A: `drive_v3` comes from `@googleapis/drive`, the Drive-only
// package of the same generator. The full `googleapis` package holds every
// Google API and made `app.asar` of the desktop app about 50 MB larger.
export class GoogleDriveApi implements DriveApi {
  private readonly drive: drive_v3.Drive

  constructor(auth: OAuth2Client) {
    this.drive = drive({ version: "v3", auth })
  }

  async listFiles(query: DriveFileQuery): Promise<DriveFile[]> {
    const response = await this.drive.files.list({
      spaces: "appDataFolder",
      q: buildQuery(query),
      fields: "files(id, name, appProperties)",
      pageSize: 1000,
    })
    const files = response.data.files ?? []
    return files.map((file) => ({
      id: requireField(file.id, "id"),
      name: requireField(file.name, "name"),
      appProperties: file.appProperties ?? {},
    }))
  }

  async uploadFile(name: string, appProperties: Record<string, string>, bytes: Uint8Array): Promise<DriveFile> {
    const response = await this.drive.files.create({
      requestBody: { name, parents: ["appDataFolder"], appProperties },
      media: { mimeType: "application/octet-stream", body: Readable.from(Buffer.from(bytes)) },
      fields: "id, name, appProperties",
    })
    return {
      id: requireField(response.data.id, "id"),
      name: requireField(response.data.name, "name"),
      appProperties: response.data.appProperties ?? {},
    }
  }

  async downloadFile(id: string): Promise<Uint8Array> {
    const response = await this.drive.files.get({ fileId: id, alt: "media" }, { responseType: "stream" })
    return streamToUint8Array(response.data)
  }

  async deleteFile(id: string): Promise<void> {
    await this.drive.files.delete({ fileId: id })
  }
}
