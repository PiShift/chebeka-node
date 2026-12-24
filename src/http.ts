import { randomUUID } from 'node:crypto';
import { apiError, ConnectionError, field } from './errors.js';
import { VERSION } from './version.js';

export interface HttpOptions {
    secretKey: string;
    baseUrl: string;
    maxRetries: number;
    timeout: number;
    fetch: typeof fetch;
}

/**
 * Sends requests to the API.
 *
 * Every POST carries an Idempotency-Key, and the same one on every retry, so a
 * retry never pays twice. It retries network failures, 429 and "key in use";
 * and 5xx for reads only, since a POST answered 5xx may already have created
 * something.
 */
export class Http {
    constructor(private readonly options: HttpOptions) {}

    get<T>(path: string, query: object = {}): Promise<T> {
        const search = new URLSearchParams();

        for (const [key, value] of Object.entries(query)) {
            if (value !== undefined && value !== null) {
                search.set(key, String(value));
            }
        }

        const suffix = search.size > 0 ? `?${search.toString()}` : '';

        return this.send<T>('GET', path + suffix);
    }

    post<T>(
        path: string,
        body: object = {},
        idempotencyKey: string = randomUUID(),
    ): Promise<T> {
        return this.send<T>('POST', path, JSON.stringify(body), idempotencyKey);
    }

    private async send<T>(
        method: 'GET' | 'POST',
        path: string,
        body?: string,
        idempotencyKey?: string,
    ): Promise<T> {
        const { secretKey, baseUrl, maxRetries, timeout } = this.options;
        const headers: Record<string, string> = {
            Authorization: `Bearer ${secretKey}`,
            Accept: 'application/json',
            'User-Agent': `chebeka-node/${VERSION} node/${process.versions.node}`,
        };

        if (idempotencyKey !== undefined) {
            headers['Content-Type'] = 'application/json';
            headers['Idempotency-Key'] = idempotencyKey;
        }

        for (let attempt = 0; ; attempt++) {
            let response: Response;
            let text: string;

            try {
                response = await this.options.fetch(`${baseUrl}/${path}`, {
                    method,
                    headers,
                    body,
                    redirect: 'manual',
                    signal: AbortSignal.timeout(timeout),
                });
                text = await response.text();
            } catch (cause) {
                if (attempt < maxRetries) {
                    await sleep(backoff(attempt, null));

                    continue;
                }

                throw new ConnectionError(
                    `Could not reach Chebeka (${reason(cause)}). ` +
                        (method === 'POST'
                            ? 'The request may have gone through: retry it with the same idempotency key.'
                            : 'Check your connection and retry.'),
                    { cause },
                );
            }

            const data = parse(text);

            if (response.ok && typeof data === 'object' && data !== null) {
                return data as T;
            }

            if (
                attempt < maxRetries &&
                shouldRetry(method, response.status, data)
            ) {
                await sleep(
                    backoff(attempt, response.headers.get('retry-after')),
                );

                continue;
            }

            throw apiError(
                response.status,
                data,
                response.headers.get('request-id'),
            );
        }
    }
}

function shouldRetry(method: string, status: number, data: unknown): boolean {
    if (status === 429) {
        return true;
    }

    if (status >= 500) {
        return method === 'GET';
    }

    // The first request with this key is still running: wait for its answer.
    return (
        status === 409 &&
        field(field(data, 'error'), 'code') === 'idempotency_key_in_use'
    );
}

/** Milliseconds before the next try: Retry-After when given, else 0.5s, 1s, 2s... */
function backoff(attempt: number, retryAfter: string | null): number {
    const seconds = retryAfter ? Number(retryAfter) : NaN;

    if (Number.isFinite(seconds)) {
        return Math.min(30, Math.max(0, seconds)) * 1000;
    }

    return Math.min(8000, 500 * 2 ** attempt) * (0.75 + Math.random() * 0.5);
}

function sleep(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function parse(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

function reason(error: unknown): string {
    const cause = field(error, 'cause');
    const source = cause instanceof Error ? cause : error;

    return source instanceof Error ? source.message : String(source);
}
