import type { PrismaClient } from '@prisma/client';
import type { WorkLogShareAuthor } from '@blex/contracts/work-logs';
import { readAuthor, subscriptionState } from '../../authors/services/profile.js';
import { publicPostWhere } from '../../posts/data/visibility.js';
import { toIsoDateTime, type WorkLogUser } from '../shared.js';

const RECENT_POST_COUNT = 3;

/** The writer under a shared log, so a reader who arrived by the link can find their posts and subscribe. */
export async function readShareAuthor(
  db: PrismaClient,
  username: string,
  viewer: WorkLogUser | null,
): Promise<WorkLogShareAuthor | null> {
  const author = await readAuthor(db, username);
  if (!author) return null;
  const [subscription, posts] = await Promise.all([
    subscriptionState(db, author, viewer),
    db.post.findMany({
      where: { AND: [publicPostWhere(), { authorId: author.id }] },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: RECENT_POST_COUNT,
      select: { slug: true, title: true, subtitle: true, image: true, readTime: true, publishedAt: true },
    }),
  ]);
  return {
    avatar: author.avatar,
    bio: author.bio,
    subscription: subscription.canSubscribe ? { isSubscribed: subscription.isSubscribed } : null,
    posts: posts.map((post) => ({
      slug: post.slug,
      title: post.title,
      subtitle: post.subtitle,
      image: post.image,
      readTime: post.readTime,
      publishedAt: toIsoDateTime(post.publishedAt?.toISOString() ?? null),
    })),
  };
}
