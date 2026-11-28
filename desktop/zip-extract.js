"use strict";

const zlib = require("zlib");

const MAX_DECOMPRESSED_BYTES = 25 * 1024 * 1024;

function cleanJsonText(buf) {
  const txt = Buffer.from(buf).toString("utf8").replace(/^\uFEFF/, "").trim();
  if (txt.startsWith("{") || txt.startsWith("[")) return txt;
  return null;
}

function decodeZipEntry(compressedBuf, method) {
  let raw;
  if (method === 0) {
    raw = compressedBuf;
  } else if (method === 8) {
    raw = zlib.inflateRawSync(compressedBuf, { maxOutputLength: MAX_DECOMPRESSED_BYTES });
  } else {
    return null;
  }
  return cleanJsonText(raw);
}

function extractFromCentralDirectory(buf) {
  if (buf.length < 22) return null;
  const minStart = Math.max(0, buf.length - 65557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= minStart; i--) {
    if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x05 && buf[i + 3] === 0x06) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (cdOffset + cdSize > buf.length) return null;

  let pos = cdOffset;
  const cdEnd = cdOffset + cdSize;
  while (pos + 46 <= cdEnd) {
    if (buf[pos] !== 0x50 || buf[pos + 1] !== 0x4b || buf[pos + 2] !== 0x01 || buf[pos + 3] !== 0x02) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const nameStart = pos + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd <= cdEnd) {
      const name = buf.subarray(nameStart, nameEnd).toString("utf8").toLowerCase();
      if (name.endsWith(".json") && localOffset + 30 <= buf.length) {
        const lNameLen = buf.readUInt16LE(localOffset + 26);
        const lExtraLen = buf.readUInt16LE(localOffset + 28);
        const dataStart = localOffset + 30 + lNameLen + lExtraLen;
        if (dataStart + compSize <= buf.length) {
          const text = decodeZipEntry(buf.subarray(dataStart, dataStart + compSize), method);
          if (text) return text;
        }
      }
    }
    pos = nameEnd + extraLen + commentLen;
  }
  return null;
}

function extractFromLocalHeaders(buf) {
  let pos = 0;
  while (pos + 30 <= buf.length) {
    if (buf[pos] !== 0x50 || buf[pos + 1] !== 0x4b || buf[pos + 2] !== 0x03 || buf[pos + 3] !== 0x04) break;
    const method = buf.readUInt16LE(pos + 8);
    const compSize = buf.readUInt32LE(pos + 18);
    const nameLen = buf.readUInt16LE(pos + 26);
    const extraLen = buf.readUInt16LE(pos + 28);
    const nameStart = pos + 30;
    const dataStart = nameStart + nameLen + extraLen;
    if (compSize <= 0 || dataStart + compSize > buf.length) break;
    const name = buf.subarray(nameStart, nameStart + nameLen).toString("utf8").toLowerCase();
    if (name.endsWith(".json")) {
      const text = decodeZipEntry(buf.subarray(dataStart, dataStart + compSize), method);
      if (text) return text;
    }
    pos = dataStart + compSize;
  }
  return null;
}

function extractJson(buffer) {
  if (!buffer || !buffer.length) return null;
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const isZip = buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b;
  if (!isZip) return cleanJsonText(buf);
  return extractFromCentralDirectory(buf) || extractFromLocalHeaders(buf);
}

module.exports = { extractJson };
