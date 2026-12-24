import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { after, beforeEach, test } from 'node:test';
import {
    ApiError,
    AuthenticationError,
    Chebeka,
    ConnectionError,
    IdempotencyError,
    InvalidRequestError,
    RateLimitError,
    SignatureVerificationError,
} from 'chebeka';

// A small server that gives the queued answers and records each request.
let answers = [];
let requests = [];
const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
        const { method, url, headers } = request;
        requests.push({ method, url, headers, body });
        const answer = answers.shift() ?? { status: 500, body: {} };

        if (answer.drop) {
            request.socket.destroy();

            return;
        }

        response.writeHead(answer.status ?? 200, {
            'Content-Type': 'application/json',
            ...answer.headers,
        });
        response.end(
            typeof answer.body === 'string'
                ? answer.body
                : JSON.stringify(answer.body),
        );
    });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;
const chebeka = new Chebeka('sk_test_abc123', { baseUrl });

after(() => server.close());
beforeEach(() => {
    answers = [];
    requests = [];
});

const fail = (status, type, code, extra = {}) => ({
    status,
    headers: { 'Retry-After': '0', 'Request-Id': 'req_1' },
    body: { error: { type, code, message: 'Nope.', ...extra } },
});

void test('refuses keys that are not secret keys', () => {
    assert.throws(() => new Chebeka('pk_test_abc'), /publishable key/);
    assert.throws(() => new Chebeka(undefined), TypeError);
});

void test('calls chebeka.app by default', async () => {
    let called;
    const fetch = (url) => {
        called = url;

        return Promise.resolve(Response.json({ object: 'account' }));
    };
    await new Chebeka('sk_test_abc', { fetch }).account.retrieve();
    assert.equal(called, 'https://chebeka.app/v1/account');
});

void test('sends the key and identifies itself', async () => {
    answers = [{ body: { object: 'account', id: 'acct_1' } }];
    assert.equal((await chebeka.account.retrieve()).id, 'acct_1');
    const [request] = requests;
    assert.equal(request.method, 'GET');
    assert.equal(request.url, '/v1/account');
    assert.equal(request.headers.authorization, 'Bearer sk_test_abc123');
    assert.match(request.headers['user-agent'], /^chebeka-node\/\d/);
    assert.equal(request.headers['idempotency-key'], undefined);
});

void test('creates a checkout session with your idempotency key', async () => {
    answers = [{ status: 201, body: { id: 'cs_1', url: 'https://x' } }];
    const params = { amount: 1500, success_url: 'https://a', cancel_url: 'b' };
    const session = await chebeka.checkoutSessions.create(params, {
        idempotencyKey: 'order-1042',
    });
    assert.equal(session.id, 'cs_1');
    assert.deepEqual(JSON.parse(requests[0].body), params);
    assert.equal(requests[0].headers['idempotency-key'], 'order-1042');
});

void test('submits an OTP and cancels, with ids escaped', async () => {
    answers = [{ body: { id: 'pay_1' } }, { body: { id: 'pay_1' } }];
    await chebeka.payments.submitOtp('pay_1', { otp: '1234', phone: '36' });
    await chebeka.payments.cancel('../x');
    assert.equal(requests[0].url, '/v1/payments/pay_1/otp');
    assert.equal(requests[1].url, '/v1/payments/..%2Fx/cancel');
    assert.equal(requests[1].body, '{}');
});

void test('retries a dropped POST with the same idempotency key', async () => {
    answers = [{ drop: true }, { status: 201, body: { id: 'pay_1' } }];
    assert.equal((await chebeka.payments.create({ amount: 1 })).id, 'pay_1');
    assert.equal(requests.length, 2);
    const keys = requests.map((r) => r.headers['idempotency-key']);
    assert.ok(keys[0]);
    assert.equal(keys[0], keys[1]);
});

void test('retries 429, "key in use" and failed reads', async () => {
    answers = [
        fail(429, 'rate_limit_error', 'rate_limited'),
        fail(409, 'invalid_request_error', 'idempotency_key_in_use'),
        { status: 201, body: { id: 'pay_1' } },
    ];
    assert.equal((await chebeka.payments.create({ amount: 1 })).id, 'pay_1');
    answers = [
        { status: 503, headers: { 'Retry-After': '0' }, body: 'busy' },
        { body: { id: 'pay_1' } },
    ];
    assert.equal((await chebeka.payments.retrieve('pay_1')).id, 'pay_1');
});

void test('never retries a POST answered with 5xx', async () => {
    answers = [{ status: 500, body: 'oops' }];
    await assert.rejects(chebeka.payments.create({ amount: 1 }), (error) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.status, 500);
        assert.equal(error.code, 'invalid_response');

        return true;
    });
    assert.equal(requests.length, 1);
});

void test('gives each error its class and details', async () => {
    const cases = [
        [401, 'authentication_error', 'api_key_invalid', AuthenticationError],
        [
            409,
            'invalid_request_error',
            'idempotency_key_reused',
            IdempotencyError,
        ],
        [
            422,
            'invalid_request_error',
            'parameter_invalid',
            InvalidRequestError,
        ],
    ];

    for (const [status, type, code, expected] of cases) {
        answers = [
            fail(status, type, code, { param: 'amount', doc_url: 'https://d' }),
        ];
        await assert.rejects(chebeka.account.retrieve(), (error) => {
            assert.equal(error.constructor, expected);
            assert.equal(error.name, expected.name);
            assert.equal(error.message, 'Nope.');
            assert.deepEqual(
                [error.status, error.code, error.param, error.docUrl],
                [status, code, 'amount', 'https://d'],
            );
            assert.equal(error.requestId, 'req_1');

            return true;
        });
    }

    answers = Array.from({ length: 3 }, () =>
        fail(429, 'rate_limit_error', 'rate_limited'),
    );
    await assert.rejects(chebeka.account.retrieve(), RateLimitError);
});

void test('says when Chebeka cannot be reached or is too slow', async () => {
    const options = { baseUrl: 'http://127.0.0.1:1', maxRetries: 0 };
    await assert.rejects(
        new Chebeka('sk_test_a', options).payments.create({ amount: 1 }),
        (error) =>
            error instanceof ConnectionError &&
            /same idempotency key/.test(error.message),
    );
    const slow = new Chebeka('sk_test_a', {
        maxRetries: 0,
        timeout: 20,
        fetch: (_url, { signal }) =>
            new Promise((_resolve, reject) =>
                signal.addEventListener('abort', () => reject(signal.reason)),
            ),
    });
    // Keeps the process alive: the timeout's own timer does not.
    const alive = setTimeout(() => {}, 1000);
    await assert.rejects(slow.account.retrieve(), ConnectionError);
    clearTimeout(alive);
});

void test('walks every page with for await', async () => {
    answers = [
        { body: { data: [{ id: 'pay_3' }, { id: 'pay_2' }], has_more: true } },
        { body: { data: [{ id: 'pay_1' }], has_more: false } },
    ];
    const ids = [];

    for await (const payment of await chebeka.payments.list({
        status: 'paid',
        wallet: undefined,
    })) {
        ids.push(payment.id);
    }

    assert.deepEqual(ids, ['pay_3', 'pay_2', 'pay_1']);
    assert.equal(requests[0].url, '/v1/payments?status=paid');
    assert.equal(
        requests[1].url,
        '/v1/payments?status=paid&starting_after=pay_2',
    );
});

const secret = 'whsec_test';
const body = JSON.stringify({
    id: 'evt_1',
    object: 'event',
    type: 'payment.paid',
    data: { object: { reference: 'Commande été' } },
});
const sign = (text, time = Math.floor(Date.now() / 1000), key = secret) =>
    `t=${time},v1=${createHmac('sha256', key).update(`${time}.${text}`).digest('hex')}`;
const { constructEvent } = Chebeka.webhooks;

void test('accepts a signed webhook as a string or a Buffer', () => {
    assert.equal(constructEvent(body, sign(body), secret).id, 'evt_1');
    const event = constructEvent(Buffer.from(body), sign(body), secret);
    assert.equal(event.data.object.reference, 'Commande été');
});

void test('refuses missing, wrong, old or malformed signatures', () => {
    const old = Math.floor(Date.now() / 1000) - 301;

    for (const signature of [
        undefined,
        '',
        'hello',
        't=1',
        `${sign(body)}00`,
        sign(`${body} `),
        sign(body, old),
        sign(body, undefined, 'whsec_other'),
    ]) {
        assert.throws(
            () => constructEvent(body, signature, secret),
            SignatureVerificationError,
        );
    }
});

void test('says to pass the raw body when it was parsed', () => {
    assert.throws(
        () => constructEvent(JSON.parse(body), sign(body), secret),
        /raw request body/,
    );
});

void test('refuses a signed body that is not an event', () => {
    assert.throws(() => constructEvent('{}', sign('{}'), secret), /not a Che/);
    assert.throws(() => constructEvent('x', sign('x'), secret), /valid JSON/);
});

void test('works with require', () => {
    const required = createRequire(import.meta.url)('chebeka');
    assert.equal(typeof required.Chebeka, 'function');
    assert.ok(new required.Chebeka('sk_test_abc').payments);
});
