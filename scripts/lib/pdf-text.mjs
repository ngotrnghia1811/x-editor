// Unit 28D, D4: a small reader of the text of a PDF that Chromium (Skia)
// writes, for the checks of "Export as PDF". WHY no dependency: `pdftotext`
// is not on every machine of the fleet (my-mini has none), and the checks
// only need to find a few lines of text. Skia writes each font as a Type0 or
// a simple font with a `/ToUnicode` map, and the text of each page in a
// Flate stream with `Tj` and `TJ` operators. This reader:
// 1. inflates every Flate stream,
// 2. reads each `/ToUnicode` map (`bfchar` and `bfrange`),
// 3. maps the font names of the resource dictionaries to those maps,
// 4. walks the content streams, and decodes the strings of `Tj` and `TJ`
//    with the map of the font of the last `Tf`.
// It does not handle encryption, object streams, or fonts with no
// `/ToUnicode`. The checks compare the text with no white space
// (`compactText`), because the reader cannot always tell a space from a
// move of the pen.
import { inflateSync } from "node:zlib"

function readObjects(text, bytes) {
  const objects = new Map()
  const pattern = /(\d+)\s+0\s+obj\b/g
  let match
  while ((match = pattern.exec(text)) !== null) {
    const number = Number(match[1])
    const start = match.index + match[0].length
    const end = text.indexOf("endobj", start)
    if (end < 0) break
    const body = text.slice(start, end)
    let stream = null
    const streamAt = body.indexOf("stream")
    if (streamAt >= 0 && /^\s*<</.test(body)) {
      let dataStart = start + streamAt + "stream".length
      if (text[dataStart] === "\r") dataStart += 1
      if (text[dataStart] === "\n") dataStart += 1
      const dict = body.slice(0, streamAt)
      const lengthMatch = /\/Length\s+(\d+)(?!\s+0\s+R)/.exec(dict)
      const dataEnd = lengthMatch ? dataStart + Number(lengthMatch[1]) : text.indexOf("endstream", dataStart)
      let data = bytes.subarray(dataStart, dataEnd)
      if (/\/FlateDecode/.test(dict)) {
        try {
          data = inflateSync(data)
        } catch {
          data = Buffer.alloc(0)
        }
      }
      stream = Buffer.from(data).toString("latin1")
    }
    objects.set(number, { body, stream })
    pattern.lastIndex = end
  }
  return objects
}

function hexToCodes(hex, width) {
  const clean = hex.replace(/[^0-9a-fA-F]/g, "")
  const codes = []
  for (let index = 0; index + width * 2 <= clean.length; index += width * 2) codes.push(Number.parseInt(clean.slice(index, index + width * 2), 16))
  return codes
}

function hexToString(hex) {
  const clean = hex.replace(/[^0-9a-fA-F]/g, "")
  let out = ""
  for (let index = 0; index + 4 <= clean.length; index += 4) out += String.fromCharCode(Number.parseInt(clean.slice(index, index + 4), 16))
  if (clean.length % 4 === 2) out += String.fromCharCode(Number.parseInt(clean.slice(-2), 16))
  return out
}

function readCMap(source) {
  const map = new Map()
  const range = /begincodespacerange\s*<([0-9a-fA-F]+)>/.exec(source)
  const width = range ? Math.max(1, range[1].length / 2) : 2
  for (const block of source.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) map.set(Number.parseInt(pair[1], 16), hexToString(pair[2]))
  }
  for (const block of source.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const entry of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]*>|\[[^\]]*\])/g)) {
      const low = Number.parseInt(entry[1], 16)
      const high = Number.parseInt(entry[2], 16)
      if (entry[3].startsWith("[")) {
        const targets = [...entry[3].matchAll(/<([0-9a-fA-F]*)>/g)].map((item) => hexToString(item[1]))
        for (let code = low; code <= high && code - low < targets.length; code += 1) map.set(code, targets[code - low])
      } else {
        const base = entry[3].slice(1, -1)
        const first = Number.parseInt(base.slice(-4) || "0", 16)
        const prefix = hexToString(base.slice(0, -4))
        for (let code = low; code <= high && code - low < 65536; code += 1) map.set(code, prefix + String.fromCharCode(first + code - low))
      }
    }
  }
  return { map, width }
}

function decodeLiteral(raw) {
  let out = ""
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index]
    if (char !== "\\") {
      out += char
      continue
    }
    const next = raw[index + 1]
    index += 1
    if (next === "n") out += "\n"
    else if (next === "r") out += "\r"
    else if (next === "t") out += "\t"
    else if (/[0-7]/.test(next)) {
      const octal = /^[0-7]{1,3}/.exec(raw.slice(index))[0]
      out += String.fromCharCode(Number.parseInt(octal, 8))
      index += octal.length - 1
    } else out += next ?? ""
  }
  return out
}

/**
 * The text of a PDF that Chromium wrote, one line per text operator group.
 * @param {Uint8Array} input
 * @returns {string}
 */
export function extractPdfText(input) {
  const bytes = Buffer.from(input)
  const text = bytes.toString("latin1")
  const objects = readObjects(text, bytes)
  // The ToUnicode map of each font object.
  const fontMaps = new Map()
  for (const [number, object] of objects) {
    if (!/\/Type\s*\/Font\b/.test(object.body)) continue
    const ref = /\/ToUnicode\s+(\d+)\s+0\s+R/.exec(object.body)
    const cmap = ref ? objects.get(Number(ref[1]))?.stream : null
    if (cmap) fontMaps.set(number, readCMap(cmap))
  }
  // The font names of the resource dictionaries.
  const names = new Map()
  const resourceTexts = [...objects.values()].map((object) => object.body)
  for (const body of resourceTexts) {
    for (const dict of body.matchAll(/\/Font\s*<<([\s\S]*?)>>/g)) {
      for (const pair of dict[1].matchAll(/\/([^\s/<>[\]()]+)\s+(\d+)\s+0\s+R/g)) if (fontMaps.has(Number(pair[2]))) names.set(pair[1], Number(pair[2]))
    }
    const ref = /\/Font\s+(\d+)\s+0\s+R/.exec(body)
    const fontDict = ref ? objects.get(Number(ref[1]))?.body : null
    if (fontDict) for (const pair of fontDict.matchAll(/\/([^\s/<>[\]()]+)\s+(\d+)\s+0\s+R/g)) if (fontMaps.has(Number(pair[2]))) names.set(pair[1], Number(pair[2]))
  }
  const lines = []
  for (const object of objects.values()) {
    const content = object.stream
    if (!content || !/\bBT\b/.test(content)) continue
    let font = null
    let line = ""
    const decode = (codes) => codes.map((code) => font?.map.get(code) ?? "").join("")
    const tokens = content.matchAll(/\/([^\s/<>[\]()]+)\s+[-\d.]+\s+Tf|<([0-9a-fA-F\s]*)>|\((?:\\.|[^\\)])*\)|\[|\]|(-?\d*\.?\d+)|\b(Tj|TJ|Td|TD|T\*|Tm|ET|')\b/g)
    for (const token of tokens) {
      if (token[1] !== undefined) {
        const number = names.get(token[1])
        font = number === undefined ? null : (fontMaps.get(number) ?? null)
      } else if (token[2] !== undefined) {
        line += decode(hexToCodes(token[2], font?.width ?? 2))
      } else if (token[0].startsWith("(")) {
        const raw = decodeLiteral(token[0].slice(1, -1))
        const width = font?.width ?? 1
        const codes = []
        for (let index = 0; index + width <= raw.length; index += width) {
          let code = 0
          for (let byte = 0; byte < width; byte += 1) code = code * 256 + raw.charCodeAt(index + byte)
          codes.push(code)
        }
        line += font ? decode(codes) : raw
      } else if (token[3] !== undefined) {
        if (Number(token[3]) < -250) line += " "
      } else if (token[4] !== undefined && token[4] !== "Tj" && token[4] !== "TJ") {
        if (line.length > 0) lines.push(line)
        line = ""
      }
    }
    if (line.length > 0) lines.push(line)
  }
  return lines.join("\n")
}

// The text with no white space, for a check that a line is in the PDF.
export function compactText(value) {
  return String(value).replace(/\s+/g, "")
}
