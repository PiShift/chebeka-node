# Chebeka for Node.js

Accept **Bankily, Sedad, BimBank and BCI Pay** from Node.js. Written in TypeScript, with nothing else to install. The money goes straight to the merchant's bank account; Chebeka never holds it.

## Install

```bash
npm install chebeka
```

Node.js 18.17 or newer, with `import` or `require`. Put your secret key, from the dashboard under **Developers → API keys**, in an environment variable:

```ini
CHEBEKA_SECRET=sk_test_...
```

Use this package on your server only: a secret key must never reach a browser or a mobile app.

## Take a payment

Create a checkout session and send the customer to its page:

```ts
import { Chebeka } from 'chebeka';

const chebeka = new Chebeka(process.env.CHEBEKA_SECRET!);

app.post('/pay', async (req, res) => {
    const session = await chebeka.checkoutSessions.create({
        amount: 1500, // whole MRU
        reference: 'CMD-1042',
        success_url:
            'https://shop.example/thanks?session={CHECKOUT_SESSION_ID}',
        cancel_url: 'https://shop.example/cart',
    });

    res.redirect(303, session.url);
});
```

On your success page, check the payment before you deliver, never the redirect alone:

```ts
const session = await chebeka.checkoutSessions.retrieve(id);

if (session.status === 'complete') {
    // paid
}
```

In test mode every wallet is simulated: choose Sedad on the payment page and it's paid a few seconds later.

## Webhooks

In the dashboard, under **Developers → Webhooks**, add your endpoint and put its secret in `CHEBEKA_WEBHOOK_SECRET`. `constructEvent` checks the signature and needs the **raw** body.

Express:

```ts
app.post(
    '/chebeka/webhook',
    express.raw({ type: 'application/json' }), // before any express.json()
    (req, res) => {
        let event;

        try {
            event = Chebeka.webhooks.constructEvent(
                req.body,
                req.headers['chebeka-signature'],
                process.env.CHEBEKA_WEBHOOK_SECRET!,
            );
        } catch {
            return res.sendStatus(400);
        }

        if (event.type === 'payment.paid') {
            markAsPaid(event.data.object.reference);
        }

        res.sendStatus(200);
    },
);
```

Next.js (`app/chebeka/webhook/route.ts`):

```ts
export async function POST(request: Request) {
    const event = Chebeka.webhooks.constructEvent(
        await request.text(),
        request.headers.get('chebeka-signature'),
        process.env.CHEBEKA_WEBHOOK_SECRET!,
    );
    // ...

    return new Response(null, { status: 200 });
}
```

Answer within 10 seconds and do slow work afterwards. The same event can arrive twice: use `event.id` to skip repeats.

## Payments

Build your own payment screen with payments. With a `wallet`, the payment starts at once and `next_action` says what the customer does:

```ts
let payment = await chebeka.payments.create({
    amount: 2500,
    wallet: 'sedad', // bankily, sedad, bimbank, bci_pay, or leave out
    customer_phone: '36123456',
    reference: 'CMD-1043',
    metadata: { order_id: '1043' },
});

payment.next_action?.instructions; // "Open Sedad and pay code 482915."

if (payment.status === 'awaiting_otp') {
    // Bankily: the customer gives you the code from their app.
    payment = await chebeka.payments.submitOtp(payment.id, { otp, phone });
}

payment = await chebeka.payments.retrieve(payment.id);
await chebeka.payments.cancel(payment.id);
```

Lists are newest first. `data` is one page; `for await` walks every page:

```ts
for await (const payment of await chebeka.payments.list({ status: 'paid' })) {
    // ...
}

const { data } = await chebeka.customers.list({ phone: '+22236123456' });
```

Field names are the same as in the [API reference](https://chebeka.app/docs).

## Errors and retries

```ts
import { ApiError, InvalidRequestError } from 'chebeka';

try {
    await chebeka.payments.create({ amount: 2500, wallet: 'bankily' });
} catch (error) {
    if (error instanceof InvalidRequestError) {
        error.code; // "wallet_not_connected"
        error.param; // "wallet"
        error.docUrl; // explains the error and the fix
    } else if (error instanceof ApiError) {
        error.status;
        error.requestId;
    }
}
```

There is also `AuthenticationError`, `PermissionError`, `IdempotencyError`, `RateLimitError`, `ConnectionError` and `SignatureVerificationError`. All extend `ChebekaError`.

Network failures and rate limits are retried twice. Every POST carries an idempotency key, the same one on each retry, so a retry never charges twice. Pass your own to make your code safe to run again:

```ts
await chebeka.payments.create(params, { idempotencyKey: 'order-1043' });
```

Change the limits with `new Chebeka(key, { maxRetries: 3, timeout: 20_000 })`.

## Development

```bash
npm install
npm test # builds, checks the types and runs the tests
```

## License

[MIT](LICENSE)
