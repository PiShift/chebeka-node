import type { Http } from './http.js';

interface ListAnswer<T> {
    data: T[];
    has_more: boolean;
}

/**
 * One page of a list, newest first. `data` holds this page; `for await` walks
 * this page and every one after it.
 */
export class Page<T extends { id: string }> implements AsyncIterable<T> {
    private constructor(
        readonly data: T[],
        readonly hasMore: boolean,
        private readonly load: (after: string) => Promise<Page<T>>,
    ) {}

    /** @internal */
    static async fetch<T extends { id: string }>(
        http: Http,
        path: string,
        params: object,
    ): Promise<Page<T>> {
        const answer = await http.get<ListAnswer<T>>(path, params);

        return new Page<T>(answer.data, answer.has_more, (after) =>
            Page.fetch<T>(http, path, { ...params, starting_after: after }),
        );
    }

    /** The next page, or null on the last one. */
    async next(): Promise<Page<T> | null> {
        const last = this.data.at(-1);

        return this.hasMore && last ? this.load(last.id) : null;
    }

    async *[Symbol.asyncIterator](): AsyncGenerator<T> {
        yield* this.data;

        for (
            let page = await this.next();
            page !== null;
            page = await page.next()
        ) {
            yield* page.data;
        }
    }
}
