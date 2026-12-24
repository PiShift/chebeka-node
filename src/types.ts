/** A wallet code. The API may add wallets, so any string is accepted. */
export type Wallet =
    | 'bankily'
    | 'sedad'
    | 'bimbank'
    | 'bci_pay'
    | (string & {});

export type PaymentStatus =
    | 'pending'
    | 'awaiting_otp'
    | 'paid'
    | 'failed'
    | 'expired'
    | 'canceled'
    | 'refunded';

/** Up to 20 keys of your own, returned as given. */
export type Metadata = Record<string, string | null>;

/** The business an API key belongs to. */
export interface Account {
    object: 'account';
    id: string;
    name: string;
    country: string;
    livemode: boolean;
}

/** What the customer must do in their wallet app while a payment is open. */
export interface NextAction {
    /**
     * `pay_code`: the customer pays `code` in their app.
     * `wallet_otp`: the customer gives you a code; send it with `payments.submitOtp()`.
     */
    type: 'pay_code' | 'wallet_otp';
    wallet: Wallet;
    code?: string | null;
    merchant_code?: string | null;
    /** Ready to show, in English. */
    instructions: string;
}

/** One attempt to collect an amount through one wallet. */
export interface Payment {
    id: string;
    object: 'payment';
    /** Whole MRU: 1500 is 1 500 MRU. */
    amount: number;
    currency: 'MRU';
    status: PaymentStatus;
    wallet: Wallet | null;
    reference: string | null;
    description: string | null;
    customer: string | null;
    customer_phone: string | null;
    wallet_reference: string | null;
    failure_code: string | null;
    failure_message: string | null;
    metadata: Metadata;
    checkout_session: string | null;
    next_action: NextAction | null;
    livemode: boolean;
    expires_at: string;
    paid_at: string | null;
    canceled_at: string | null;
    created_at: string;
}

/** A hosted payment page for one amount. Send the customer to `url`. */
export interface CheckoutSession {
    id: string;
    object: 'checkout_session';
    url: string;
    /** `complete` means paid. */
    status: 'open' | 'complete' | 'expired';
    amount: number;
    currency: 'MRU';
    wallet: Wallet | null;
    reference: string | null;
    description: string | null;
    customer_phone: string | null;
    metadata: Metadata;
    success_url: string;
    cancel_url: string;
    locale: 'fr' | 'ar' | null;
    /** The newest payment attempt, or null before the customer picks a wallet. */
    payment: Payment | null;
    livemode: boolean;
    expires_at: string;
    completed_at: string | null;
    created_at: string;
}

/** Someone who paid you, recognised by their phone number. */
export interface Customer {
    id: string;
    object: 'customer';
    phone: string;
    name: string | null;
    email: string | null;
    livemode: boolean;
    created_at: string;
}

export interface CreateCheckoutSessionParams {
    /** Whole MRU, no decimals. */
    amount: number;
    success_url: string;
    cancel_url: string;
    wallet?: Wallet;
    reference?: string;
    description?: string;
    customer_phone?: string;
    locale?: 'fr' | 'ar';
    /** Minutes before the page expires. */
    expires_in?: number;
    metadata?: Metadata;
}

export interface CreatePaymentParams {
    /** Whole MRU, no decimals. */
    amount: number;
    wallet?: Wallet;
    reference?: string;
    description?: string;
    customer_phone?: string;
    customer?: string;
    customer_name?: string;
    customer_email?: string;
    /** Minutes before the payment expires. */
    expires_in?: number;
    metadata?: Metadata;
}

export interface ListParams {
    /** 1 to 100, 10 by default. */
    limit?: number;
    /** The id of the last object of the previous page. */
    starting_after?: string;
}

export interface ListPaymentsParams extends ListParams {
    status?: PaymentStatus;
    wallet?: Wallet;
    reference?: string;
    created_from?: string;
    created_to?: string;
}

export interface ListCustomersParams extends ListParams {
    phone?: string;
}

export interface RequestOptions {
    /** Your own key, such as the order id. A random one is sent otherwise. */
    idempotencyKey?: string;
}

interface EventBase<Type extends string, DataObject> {
    /** The same event can arrive twice: use the id to skip repeats. */
    id: string;
    object: 'event';
    type: Type;
    /** Unix time, in seconds. */
    created: number;
    livemode: boolean;
    data: { object: DataObject };
}

export type PaymentEvent = EventBase<
    | 'payment.created'
    | 'payment.paid'
    | 'payment.failed'
    | 'payment.expired'
    | 'payment.refunded',
    Payment
>;

export type OtherEvent = EventBase<
    'wallet.disconnected' | 'webhook.test',
    Record<string, unknown>
>;

/** A webhook event. Checking `type` tells TypeScript what `data.object` is. */
export type ChebekaEvent = PaymentEvent | OtherEvent;
