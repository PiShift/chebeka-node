import { createHmac, timingSafeEqual } from 'node:crypto';
import { ChebekaError, field, SignatureVerificationError } from './errors.js';
import type { ChebekaEvent } from './types.js';

export interface WebhookOptions {
    /** Refuse signatures older than this many seconds. 300 by default. */
    tolerance?: number;
}

/**
 * Checks a webhook's signature and returns its event.
 *
 * Pass the RAW request body (a string or Buffer), not an object your framework
 * parsed, and the `Chebeka-Signature` header.
 */
export function constructEvent(
    rawBody: string | Uint8Array,
    signature: string | string[] | null | undefined,
    secret: string,
    options: WebhookOptions = {},
): ChebekaEvent {
    if (typeof rawBody !== 'string' && !(rawBody instanceof Uint8Array)) {
        throw new TypeError(
            'Pass the raw request body as a string or Buffer. In Express, use express.raw({ type: "application/json" }) on this route.',
        );
    }

    if (!secret) {
        throw new TypeError(
            'No webhook signing secret. Copy it from the dashboard, under Developers → Webhooks.',
        );
    }

    verify(
        rawBody,
        Array.isArray(signature) ? signature.join(',') : signature,
        secret,
        options.tolerance ?? 300,
    );

    let event: unknown;

    try {
        event = JSON.parse(
            typeof rawBody === 'string'
                ? rawBody
                : Buffer.from(rawBody).toString('utf8'),
        );
    } catch (cause) {
        throw new ChebekaError('The webhook body is not valid JSON.', {
            cause,
        });
    }

    if (field(event, 'object') !== 'event') {
        throw new ChebekaError('The webhook body is not a Chebeka event.');
    }

    return event as ChebekaEvent;
}

function verify(
    body: string | Uint8Array,
    header: string | null | undefined,
    secret: string,
    tolerance: number,
): void {
    if (!header?.trim()) {
        throw new SignatureVerificationError(
            'The request has no Chebeka-Signature header.',
        );
    }

    let timestamp = '';
    const signatures: string[] = [];

    for (const part of header.split(',')) {
        const [key, value = ''] = part.trim().split('=', 2);

        if (key === 't' && /^\d+$/.test(value)) {
            timestamp = value;
        } else if (key === 'v1') {
            signatures.push(value);
        }
    }

    if (!timestamp || signatures.length === 0) {
        throw new SignatureVerificationError(
            'The Chebeka-Signature header is malformed.',
        );
    }

    if (Math.abs(Date.now() / 1000 - Number(timestamp)) > tolerance) {
        throw new SignatureVerificationError(
            'The webhook signature is too old. Check your server clock if this keeps happening.',
        );
    }

    const expected = createHmac('sha256', secret)
        .update(`${timestamp}.`)
        .update(body)
        .digest();

    const matches = signatures.some((signature) => {
        const given = Buffer.from(signature, 'hex');

        return (
            given.length === expected.length && timingSafeEqual(given, expected)
        );
    });

    if (!matches) {
        throw new SignatureVerificationError(
            "The webhook signature does not match. Check the endpoint's signing secret, and that you pass the raw body.",
        );
    }
}
