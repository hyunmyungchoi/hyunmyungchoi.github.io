import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orderPosts } from '../src/lib/posts.js';

test('latest feed and series links sort same-day installments numerically, independent of filenames', () => {
  const entries = [
    ['7-2', 'z', 7, '2026-12-26'],
    ['7-10', 'm', 7, '2026-12-26'],
    ['6-2', 'b', 6, '2026-12-20'],
    ['7-1', 'a', 7, '2026-12-26'],
    ['6-1', 'c', 6, '2026-12-09'],
    ['8', 'x', 8, '2026-12-26'],
  ].map(([title, slug, order, publishedAt]) => ({ series: 'promotion', title, slug, order, publishedAt }));
  const feed = orderPosts(entries);
  assert.deepEqual(feed.map(post => post.title), ['8', '7-10', '7-2', '7-1', '6-2', '6-1']);
  const series = feed.toSorted((a, b) => a.seriesPosition - b.seriesPosition);
  assert.deepEqual(series.map(post => post.title), ['6-1', '6-2', '7-1', '7-2', '7-10', '8']);
});

test('feed prioritizes date while series order is independent for each series', () => {
  const feed = orderPosts([
    { title: 'Second', slug: 'two', series: 'msa', order: 2, publishedAt: '2026-10-01' },
    { title: 'Other', slug: 'other', series: 'nubo', order: 9, publishedAt: '2026-10-02' },
    { title: 'First', slug: 'one', series: 'msa', order: 1, publishedAt: '2026-10-03' },
  ]);
  assert.deepEqual(feed.map(post => [post.slug, post.seriesPosition]), [['one', 0], ['other', 0], ['two', 1]]);
});
