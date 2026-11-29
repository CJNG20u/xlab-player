/** Subsonic / OpenSubsonic response envelope and an XML serializer for it. */

export const SUBSONIC_API_VERSION = '1.16.1';

export type SubsonicErrorCode = 0 | 10 | 20 | 30 | 40 | 41 | 50 | 60 | 70;

export interface SubsonicEnvelope {
  'subsonic-response': Record<string, unknown>;
}

function base(status: 'ok' | 'failed'): Record<string, unknown> {
  return {
    status,
    version: SUBSONIC_API_VERSION,
    type: 'xlab-player',
    serverVersion: '1.0.0',
    openSubsonic: true,
  };
}

export function okResponse(payload: Record<string, unknown> = {}): SubsonicEnvelope {
  return {'subsonic-response': {...base('ok'), ...payload}};
}

export function errorResponse(code: SubsonicErrorCode, message: string): SubsonicEnvelope {
  return {'subsonic-response': {...base('failed'), error: {code, message}}};
}

const XML_INVALID_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

export function escapeXml(value: string): string {
  return value
    .replace(XML_INVALID_CHARS, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function isScalar(value: unknown): value is string | number | boolean {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
}

/**
 * Serializes one element. Scalar properties become attributes, nested objects become child elements,
 * arrays become repeated child elements named after the property, and a `value` property is the
 * element's text content (used for things like lyrics).
 */
function elementToXml(name: string, node: Record<string, unknown>): string {
  let attrs = '';
  let children = '';
  let text = '';
  for (const [key, value] of Object.entries(node)) {
    if (value === undefined || value === null) continue;
    if (key === 'value' && isScalar(value)) {
      text = escapeXml(String(value));
    } else if (isScalar(value)) {
      attrs += ` ${key}="${escapeXml(String(value))}"`;
    } else if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === 'object') {
          children += elementToXml(key, item as Record<string, unknown>);
        } else if (isScalar(item)) {
          children += `<${key}>${escapeXml(String(item))}</${key}>`;
        }
      }
    } else if (typeof value === 'object') {
      children += elementToXml(key, value as Record<string, unknown>);
    }
  }
  if (!children && !text) return `<${name}${attrs}/>`;
  return `<${name}${attrs}>${text}${children}</${name}>`;
}

export function toXml(envelope: SubsonicEnvelope): string {
  const body = elementToXml('subsonic-response', envelope['subsonic-response']);
  // Subsonic clients expect the namespace on the root element.
  const withNs = body.replace('<subsonic-response', '<subsonic-response xmlns="http://subsonic.org/restapi"');
  return `<?xml version="1.0" encoding="UTF-8"?>\n${withNs}`;
}
