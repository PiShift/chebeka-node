import { Http } from './http.js';
import { Page } from './page.js';
import type {
    Account,
    CheckoutSession,
    CreateCheckoutSessionParams,
    CreatePaymentParams,
    Customer,
    ListCustomersParams,
    ListPaymentsParams,
    Payment,
    RequestOptions,
} from './types.js';
import { constructEvent } from './webhooks.js';

export * from './types.js';
export {
    ApiError,
    AuthenticationError,
    ChebekaError,
    ConnectionError,
    IdempotencyError,
    InvalidRequestError,
    PermissionError,
    RateLimitError,
    SignatureVerificationError,
} from './errors.js';
export { Page } from './page.js';
export type { WebhookOptions } from './webhooks.js';

export interface ChebekaOptions {
    /** The Chebeka address, without /v1. https://chebeka.app by default. */
    baseUrl?: string;
    /** Retries after a network error, 429 or 5xx. 2 by default. */
    maxRetries?: number;
    /** Milliseconds per request. 30 000 by default. */
    timeout?: number;
    /** Your own fetch, for a proxy or tests. */
    fetch?: typeof fetch;
}

/**
 * The Chebeka API client, for your server only: never ship a secret key to a
 * browser or a mobile app.
 *
 * The key decides the mode: sk_test_ keys use simulated wallets, sk_live_ keys
 * move real money.
 */
export class Chebeka {
    /** Checks webhooks. Needs no API key. */
    static readonly webhooks = { constructEvent };

    readonly account: AccountService;
    readonly checkoutSessions: CheckoutSessionService;
    readonly payments: PaymentService;
    readonly customers: CustomerService;

    constructor(secretKey: string, options: ChebekaOptions = {}) {
        if (!/^sk_(test|live)_\w+$/.test(secretKey ?? '')) {
            throw new TypeError(
                secretKey?.startsWith('pk_')
                    ? 'This is a publishable key (pk_...). The server API needs a secret key (sk_test_... or sk_live_...).'
                    : 'A Chebeka secret key starts with sk_test_ or sk_live_. Find yours in the dashboard under Developers → API keys.',
            );
        }

        const address = (options.baseUrl ?? 'https://chebeka.app').replace(
            /\/+$/,
            '',
        );
        const http = new Http({
            secretKey,
            baseUrl: address.endsWith('/v1') ? address : `${address}/v1`,
            maxRetries: Math.max(0, options.maxRetries ?? 2),
            timeout: options.timeout ?? 30_000,
            fetch: options.fetch ?? fetch,
        });

        this.account = new AccountService(http);
        this.checkoutSessions = new CheckoutSessionService(http);
        this.payments = new PaymentService(http);
        this.customers = new CustomerService(http);
    }
}

class AccountService {
    constructor(private readonly http: Http) {}

    /** The business and mode of your API key. Handy to check a key works. */
    retrieve(): Promise<Account> {
        return this.http.get('account');
    }
}

class CheckoutSessionService {
    constructor(private readonly http: Http) {}

    /** Create a hosted payment page, then redirect the customer to its `url`. */
    create(
        params: CreateCheckoutSessionParams,
        options: RequestOptions = {},
    ): Promise<CheckoutSession> {
        return this.http.post(
            'checkout_sessions',
            params,
            options.idempotencyKey,
        );
    }

    /** Retrieve a session. It is paid when its status is `complete`. */
    retrieve(id: string): Promise<CheckoutSession> {
        return this.http.get(`checkout_sessions/${encodeURIComponent(id)}`);
    }
}

class PaymentService {
    constructor(private readonly http: Http) {}

    /**
     * Create a payment. With a `wallet` it starts at once, and `next_action`
     * says what the customer does.
     */
    create(
        params: CreatePaymentParams,
        options: RequestOptions = {},
    ): Promise<Payment> {
        return this.http.post('payments', params, options.idempotencyKey);
    }

    retrieve(id: string): Promise<Payment> {
        return this.http.get(`payments/${encodeURIComponent(id)}`);
    }

    /** Your payments, newest first. */
    list(params: ListPaymentsParams = {}): Promise<Page<Payment>> {
        return Page.fetch(this.http, 'payments', params);
    }

    /** Send the code the customer received (Bankily), with the phone that pays. */
    submitOtp(
        id: string,
        params: { otp: string; phone: string },
        options: RequestOptions = {},
    ): Promise<Payment> {
        return this.http.post(
            `payments/${encodeURIComponent(id)}/otp`,
            params,
            options.idempotencyKey,
        );
    }

    /** Cancel a payment the customer has not paid yet. */
    cancel(id: string, options: RequestOptions = {}): Promise<Payment> {
        return this.http.post(
            `payments/${encodeURIComponent(id)}/cancel`,
            {},
            options.idempotencyKey,
        );
    }
}

class CustomerService {
    constructor(private readonly http: Http) {}

    retrieve(id: string): Promise<Customer> {
        return this.http.get(`customers/${encodeURIComponent(id)}`);
    }

    /** Your customers, newest first. Filter by `phone` to find one. */
    list(params: ListCustomersParams = {}): Promise<Page<Customer>> {
        return Page.fetch(this.http, 'customers', params);
    }
}
