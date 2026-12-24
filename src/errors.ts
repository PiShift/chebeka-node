/** Every error this package throws, except a TypeError for a wrong setup. */
export class ChebekaError extends Error {
    constructor(message: string, options?: ErrorOptions) {
        super(message, options);
        this.name = new.target.name;
    }
}

/** Chebeka could not be reached, or did not answer in time, after retries. */
export class ConnectionError extends ChebekaError {}

/** A webhook's signature is missing, wrong or too old. Answer 400. */
export class SignatureVerificationError extends ChebekaError {}

export interface ApiErrorDetails {
    status: number;
    type: string;
    code: string;
    param: string | null;
    docUrl: string | null;
    requestId: string | null;
}

/**
 * The API answered with an error. Branch on `code`, which never changes; the
 * message is for developers.
 */
export class ApiError extends ChebekaError {
    readonly status: number;
    readonly type: string;
    readonly code: string;
    readonly param: string | null;
    readonly docUrl: string | null;
    readonly requestId: string | null;

    constructor(message: string, details: ApiErrorDetails) {
        super(message);
        this.status = details.status;
        this.type = details.type;
        this.code = details.code;
        this.param = details.param;
        this.docUrl = details.docUrl;
        this.requestId = details.requestId;
    }
}

/** 401: the key is missing, wrong or revoked. */
export class AuthenticationError extends ApiError {}

/** 403: for example a live key before the business is verified. */
export class PermissionError extends ApiError {}

/** 400, 404 or 422: a mistake in the request. */
export class InvalidRequestError extends ApiError {}

/** The Idempotency-Key was used for a different request, or is in use. */
export class IdempotencyError extends InvalidRequestError {}

/** 429, after retries. */
export class RateLimitError extends ApiError {}

/** The error class for an API answer, from its `type` and `code`. */
export function apiError(
    status: number,
    body: unknown,
    requestId: string | null,
): ApiError {
    const error = field(body, 'error');
    const text = (key: string) => {
        const value = field(error, key);

        return typeof value === 'string' ? value : null;
    };
    const type = text('type') ?? 'api_error';
    const code = text('code') ?? 'invalid_response';
    const message =
        text('message') ??
        `Chebeka answered ${status} with an unexpected body.`;

    return new (errorClass(type, code))(message, {
        status,
        type,
        code,
        param: text('param'),
        docUrl: text('doc_url'),
        requestId,
    });
}

function errorClass(type: string, code: string): typeof ApiError {
    if (type === 'authentication_error') {
        return AuthenticationError;
    }

    if (type === 'permission_error') {
        return PermissionError;
    }

    if (type === 'rate_limit_error') {
        return RateLimitError;
    }

    if (code.startsWith('idempotency_key_')) {
        return IdempotencyError;
    }

    return type === 'invalid_request_error' ? InvalidRequestError : ApiError;
}

export function field(value: unknown, key: string): unknown {
    return typeof value === 'object' && value !== null
        ? (value as Record<string, unknown>)[key]
        : undefined;
}
