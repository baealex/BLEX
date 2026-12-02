export type PostsSource = 'published' | 'scheduled';

export const DEFAULT_POSTS_ORDER = '-publishedDate';

const publishedOnlyOrders = new Set(['-countViews', 'countViews']);

export const isPostsOrderAvailable = (source: PostsSource, order: string) =>
    source === 'published' || !publishedOnlyOrders.has(order);

export const postsOrderFor = (source: PostsSource, order: string) =>
    isPostsOrderAvailable(source, order) ? order : DEFAULT_POSTS_ORDER;
