// Compiled, never run: the types a developer relies on.
import { Chebeka } from '../src/index.js';
import type { Payment } from '../src/index.js';

const chebeka = new Chebeka('sk_test_abc');

export async function usage(raw: Buffer): Promise<string | null> {
    const session = await chebeka.checkoutSessions.create({
        amount: 1500,
        success_url: 'https://example.com/thanks',
        cancel_url: 'https://example.com/cart',
    });
    const attempt: Payment | null = session.payment;

    // @ts-expect-error amount is required
    await chebeka.payments.create({ wallet: 'sedad' });

    const event = Chebeka.webhooks.constructEvent(raw, 't=1,v1=a', 'whsec_a');

    if (event.type === 'payment.paid') {
        return event.data.object.reference;
    }

    return attempt?.id ?? null;
}
