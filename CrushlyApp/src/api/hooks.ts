import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import * as service from './service';
import { pagesToItems } from '../lib/paging';
import type { SendDraft, TrendTerm } from './service';
import { liveMomentUserIds } from '../lib/profileTap';
import { openWhisperLive, type WhisperLive, type WhisperLiveStatus } from '../lib/whisperLive';
import { applyUpTo } from '../lib/messageStatus';
import { stillTyping } from '../lib/presence';
import { optimisticRepostCount } from '../lib/repost';
import type {
  AppNotification, Badges, BlockedMember, ConversationDetail, ConversationSummary, CrushesResponse, CrushResult,
  DiscoverPage, FullProfile, Me, Message, MomentsFeed, Preferences, Privacy, NotificationSettings, Moment,
  Post, PostComment, ReactionKind, RankedPost, FlowCursor, PeerPresence,
} from './types';

export const keys = {
  me: ['me'] as const,
  invite: ['invite'] as const,
  discover: ['discover'] as const,
  user: (id: number) => ['user', id] as const,
  crushes: ['crushes'] as const,
  conversations: ['conversations'] as const,
  conversation: (id: number) => ['conversation', id] as const,
  moments: ['moments'] as const,
  momentCircles: ['moment-circles'] as const,
  flow: ['flow'] as const,
  notifications: ['notifications'] as const,
  badges: ['badges'] as const,
  blocks: ['blocks'] as const,
  circles: ['circles'] as const,
  circle: (id: number) => ['circle', id] as const,
  circleFeed: (id: number) => ['circle-feed', id] as const,
  circleMessages: (id: number) => ['circle-messages', id] as const,
  post: (id: number) => ['post', id] as const,
  postComments: (id: number) => ['post-comments', id] as const,
  closeOnes: ['close-ones'] as const,
  spacePosts: (id: number) => ['space-posts', id] as const,
  publicFlow: ['public-flow'] as const,
  update: ['app-update'] as const,
  search: (q: string) => ['search', q] as const,
  spaceBanner: (viewerId: number, targetId: number) => ['space-banner', viewerId, targetId] as const,
  keep: (id: number) => ['keep', id] as const,
  savedPosts: ['saved-posts'] as const,
  crushesFeed: ['crushes-feed'] as const,
};

/**
 * Every list a post is offered on, refreshed together.
 *
 * A post is one row, and it is drawn by several surfaces: Flow, Crushes, the
 * Space it was written in, the saved drawer. Invalidation used to name one of
 * them, so a member could publish in their Space, open Crushes, and find the
 * page exactly as it was — the posts were there, the screen was holding a stale
 * page until the app restarted. Nothing about that looks like a cache problem
 * from the outside; it looks like the post was never published.
 *
 * Prefix keys on purpose: `crushes-feed` matches `['crushes-feed', 20]`, and
 * `space-posts` matches every Space, because a post can be the newest row on
 * more than one of them.
 */
function postsChanged(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: keys.flow });
  void qc.invalidateQueries({ queryKey: keys.publicFlow });
  void qc.invalidateQueries({ queryKey: keys.crushesFeed });
  void qc.invalidateQueries({ queryKey: ['space-posts'] });
  void qc.invalidateQueries({ queryKey: keys.savedPosts });
}

/* ------------------------------------------------------------------ queries */

export const useMe = (enabled = true) =>
  useQuery({ queryKey: keys.me, queryFn: () => service.getMe(), enabled, staleTime: 30_000 });

/** Settings-only referral data; the RPC returns no other member's referrals. */
export const useInviteInfo = (enabled = true) =>
  useQuery({ queryKey: keys.invite, queryFn: service.inviteInfo, enabled, staleTime: 15_000 });

export const useSpaceBanner = (viewerId?: number, targetId?: number) =>
  useQuery({ queryKey: keys.spaceBanner(viewerId ?? 0, targetId ?? 0), queryFn: () => service.spaceBanner(targetId!), enabled: !!viewerId && !!targetId, staleTime: 0 });

/* ----------------------------------------------------------------- identity */
/*
 * Identity arrives once and then sits still. It is recalculated on a schedule,
 * not in response to anything this app does, so re-asking on every screen would
 * be polling the server for an answer that changes three times a day — and it
 * would put a scoring round-trip in the path of opening a profile.
 *
 * `retry: 1` and the silent failure below are the "must never break the app"
 * rule: if the engine is off, misconfigured or mid-migration, the profile shows
 * no identity section at all rather than an error.
 */
export const useMyIdentity = (enabled = true) =>
  useQuery({
    queryKey: ['identity', 'mine'],
    queryFn: () => service.myIdentity(),
    enabled,
    staleTime: 5 * 60_000,
    retry: 1,
  });

export const useMemberIdentity = (memberId: number, enabled = true) =>
  useQuery({
    queryKey: ['identity', 'member', memberId],
    queryFn: () => service.memberIdentity(memberId),
    enabled: enabled && Number.isFinite(memberId) && memberId > 0,
    staleTime: 5 * 60_000,
    retry: 1,
  });

export const useSetIdentityVisible = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (visible: boolean) => service.setIdentityVisible(visible),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['identity'] });
    },
  });
};

export const useDiscover = () =>
  useQuery({ queryKey: keys.discover, queryFn: () => service.discover(), staleTime: 60_000 });

export const useUser = (id: number, enabled = true) =>
  useQuery({ queryKey: keys.user(id), queryFn: () => service.loadProfile(id), enabled: enabled && Number.isFinite(id) && id > 0, staleTime: 30_000 });

export const useCrushes = () =>
  useQuery({ queryKey: keys.crushes, queryFn: () => service.crushes(), staleTime: 15_000 });

export const useConversations = () =>
  useQuery({
    queryKey: keys.conversations,
    queryFn: () => service.conversations(),
    staleTime: 5_000,
    refetchInterval: 12_000,
  });

export const useConversation = (id: number) =>
  useQuery({ queryKey: keys.conversation(id), queryFn: () => service.conversation(id) });

/** Share a post to Moments: refreshes both surfaces that show Moments. */
export function useSharePostToMoment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { postId: number; audience?: 'everyone' | 'connections'; body?: string }) =>
      service.sharePostToMoment(input.postId, { audience: input.audience, body: input.body }),
    onSuccess: () => {
      for (const key of [keys.moments, keys.momentCircles, keys.publicFlow]) {
        void qc.invalidateQueries({ queryKey: key });
      }
    },
  });
}

export const useMoments = () =>
  useQuery({ queryKey: keys.moments, queryFn: () => service.momentsFeed(), staleTime: 20_000 });

/**
 * The smaller set: people you have actually come across here.
 *
 * Same shape as `useMoments`, so the row above the feed groups and orders it
 * exactly the same way. The difference is who is in it — see `momentCirclesFeed`.
 * A separate key because it is a different question with a different answer:
 * opening a Space or adding someone up must be able to refresh the ring without
 * re-fetching the Discover grid.
 */
export const useMomentCircles = () =>
  useQuery({
    queryKey: keys.momentCircles,
    queryFn: () => service.momentCirclesFeed(),
    staleTime: 20_000,
  });

/**
 * The members whose Moment is still live and unseen.
 *
 * The ring is drawn by whoever draws the picture, so what it needs from the data
 * is one membership test — not the feed itself, and not a second request. This
 * reads the Moments query every other Moments surface already uses, so a Space
 * and the row above the feed agree about who has something new.
 */
export function useMomentRings(): Set<number> {
  const { data } = useMoments();
  return useMemo(() => {
    const ids = new Set<number>();
    for (const group of data?.others ?? []) if (group.hasUnseen) ids.add(group.user.id);
    return ids;
  }, [data]);
}

/**
 * Everybody with a Moment that is live right now — looked at or not, mine
 * included.
 *
 * `visible_moments` already drops anything past its expiry and anything this
 * member may not see, so presence in this set *is* the backend's answer to "is
 * there something to watch". That is what a tap on a picture consults, and it is
 * deliberately the same response the rings are drawn from: a ring and a door
 * cannot disagree about who has something live.
 */
export function useLiveMomentUsers(): Set<number> {
  const { data } = useMoments();
  return useMemo(() => liveMomentUserIds(data), [data]);
}

/** Debounced by the caller: only queries once the text is worth asking about. */
export const useSearch = (query: string, category: import('./types').SearchCategory, filters: import('./types').SearchFilters) =>
  useQuery({
    queryKey: [...keys.search(query), category, filters] as const,
    queryFn: () => service.searchAll(query, category, filters),
    enabled: query.trim().length >= 2,
    staleTime: 15_000,
  });

export const useIsHolupAdmin = () => useQuery({ queryKey: ['is-holup-admin'], queryFn: service.isHolupAdmin, staleTime: 60_000 });
export const useAppSettings = () => useQuery({ queryKey: ['app-settings'], queryFn: service.appSettings, staleTime: 15_000, refetchInterval: 30_000 });

export const useHolupTrends = (enabled: boolean) =>
  useQuery({ queryKey: ['holup-trends'], queryFn: () => service.holupTrends(), enabled, staleTime: 60_000 });

/** Discover's clips rail. Same TTL as the public feed it sits above. */
export const useTrendingClips = () =>
  useQuery({ queryKey: ['trending-clips'] as const, queryFn: () => service.trendingClips(12), staleTime: 30_000 });

export const usePublicFlow = () =>
  useQuery({ queryKey: keys.publicFlow, queryFn: () => service.publicFlow(), staleTime: 30_000 });

/**
 * Is there a newer build? Only asked on Android, and only every few hours —
 * an update check is not worth a request on every open.
 */
export const useAppUpdate = (currentVersionCode: number) =>
  useQuery({
    queryKey: keys.update,
    queryFn: () => service.appUpdate(),
    /* Asked from every build, not just Android. The web build needs it for the
       same reason the phone did — to know which APK is the current one and to
       hand a member the file — and the answer is a version number and a link,
       nothing that only a phone can use. */
    enabled: true,
    staleTime: 6 * 60 * 60 * 1000,
    retry: 1,
    select: (u) => ({
      ...u,
      // An update is only an update if the number actually went up, and only
      // worth offering if we can hand over a file.
      available: !!u.apkUrl && u.versionCode > currentVersionCode,
      required: !!u.apkUrl && u.minVersionCode > currentVersionCode,
    }),
  });

export const useNotifications = () =>
  useQuery({
    queryKey: keys.notifications,
    queryFn: () => service.notifications(),
    staleTime: 5_000,
  });

export const useBlocks = () =>
  useQuery({ queryKey: keys.blocks, queryFn: () => service.listBlocks() });

export const useCircleHighlights = (limit = 8) =>
  useQuery({
    queryKey: ['circle-highlights', limit],
    queryFn: () => service.circleHighlights(limit),
    staleTime: 20_000,
  });

export const useCircleRequests = () =>
  useQuery({
    queryKey: ['circle-requests'],
    queryFn: () => service.myCircleRequests(),
    staleTime: 15_000,
    refetchInterval: 45_000,
  });

/** Asking to join. Invalidates the state of the button that asked. */
export const useRequestJoinCircle = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (circleId: number) => service.requestJoinCircle(circleId),
    onSuccess: (_res, circleId) => {
      qc.invalidateQueries({ queryKey: ['circle-request-state', circleId] });
      qc.invalidateQueries({ queryKey: ['member-circles'] });
    },
  });
};

/**
 * An owner's answer.
 *
 * Answering changes four things at once — the desk, the room's member list, the
 * person's own state, and (if they were found through it) discovery. All of them
 * are refreshed, because a button that says "pending" after a decline has not
 * been answered as far as the person looking at it is concerned.
 */
export const useDecideCircleRequest = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { requestId: number; approve: boolean; circleId?: number }) =>
      service.decideCircleRequest(input.requestId, input.approve),
    onSuccess: (_res, input) => {
      qc.invalidateQueries({ queryKey: ['circle-requests'] });
      qc.invalidateQueries({ queryKey: keys.circles });
      qc.invalidateQueries({ queryKey: ['member-circles'] });
      qc.invalidateQueries({ queryKey: ['circle-manage'] });
      qc.invalidateQueries({ queryKey: ['circles-discover'] });
      if (input.circleId) qc.invalidateQueries({ queryKey: ['circle-preview', input.circleId] });
    },
  });
};

export const useCircleRequestState = (circleId: number, enabled = true) =>
  useQuery({
    queryKey: ['circle-request-state', circleId],
    queryFn: () => service.circleRequestState(circleId),
    enabled: enabled && Number.isFinite(circleId) && circleId > 0,
    staleTime: 30_000,
  });

/**
 * `enabled` exists for the Space: a visitor's page shows *their* Circles, not
 * yours, and the two are different requests rather than two shapes of one.
 */
/**
 * People who opened my Space, newest first.
 *
 * `days` is part of the query key rather than a filter applied after the fact:
 * "today" and "all time" are two different requests, and caching one under the
 * other's key is how a screen ends up showing yesterday's answer.
 */
export const useSpaceViewers = (days = 0, enabled = true) =>
  useInfiniteQuery({
    queryKey: ['space-viewers', days],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => service.spaceViewers(days, pageParam),
    getNextPageParam: (last, pages) => (last.items.length === 100 ? pages.length * 100 : undefined),
    enabled,
    staleTime: 30_000,
  });

export const useSpaceViewCount = (days = 0, enabled = true) =>
  useQuery({
    queryKey: ['space-view-count', days],
    queryFn: () => service.spaceViewCount(days),
    enabled,
    staleTime: 30_000,
  });

export const useMyCircles = (enabled = true) =>
  useQuery({
    queryKey: keys.circles,
    queryFn: () => service.myCircles(),
    enabled,
    staleTime: 10_000,
    refetchInterval: 30_000,
  });

export const useCircle = (circleId: number) =>
  useQuery({
    queryKey: keys.circle(circleId),
    queryFn: () => service.circleSpace(circleId),
    staleTime: 15_000,
  });

export const usePostCommentSettings = (postId: number | null) =>
  useQuery({
    queryKey: ['post-comment-settings', postId],
    queryFn: () => service.postCommentsEnabled(postId!),
    enabled: postId !== null,
    staleTime: 0,
  });

/** What a Circle has posted. Paginated like the Flow: older posts load on ask. */
export function useCircleFeed(circleId: number, limit = 20) {
  // Same reason as `useFlow`: a page must be appended, not swapped in.
  const query = useInfiniteQuery({
    queryKey: [...keys.circleFeed(circleId), limit],
    initialPageParam: null as number | null,
    queryFn: ({ pageParam }) => service.circleFeed(circleId, limit, pageParam),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const posts = useMemo<Post[]>(() => pagesToItems<Post>(query.data?.pages), [query.data]);
  return {
    ...query,
    posts,
    loadOlder: () => {
      if (!query.isFetchingNextPage && query.hasNextPage) void query.fetchNextPage();
    },
    refresh: () => void query.refetch(),
  };
}

/**
 * A room's conversation. Polls rather than subscribes — the same reason Whispers
 * do: it is simple, it survives a dropped socket, and a Circle is a small room
 * where a few seconds' delay costs nothing.
 */
export const useCircleMessages = (circleId: number) =>
  useQuery({
    queryKey: keys.circleMessages(circleId),
    queryFn: () => service.circleMessages(circleId),
    staleTime: 3_000,
    refetchInterval: 8_000,
  });

/**
 * What this member has posted, a page at a time.
 *
 * This used to be one query for one page: the newest twenty posts and nothing
 * after them, with no cursor to ask for the rest. On a Space with more than
 * twenty posts that is the bug people reported by hand — you scroll, and the
 * posts stop, as though the older ones had been taken away. It pages now, with
 * `loadOlder` reaching for the next cursor as the list approaches its end.
 */
export function useSpacePosts(memberId: number, enabled = true) {
  const on = enabled && Number.isFinite(memberId) && memberId > 0;
  const query = useInfiniteQuery({
    queryKey: keys.spacePosts(memberId),
    initialPageParam: null as number | null,
    queryFn: ({ pageParam }) => service.spacePosts(memberId, 20, pageParam),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: on,
    staleTime: 20_000,
  });
  const posts = useMemo<Post[]>(() => pagesToItems<Post>(query.data?.pages), [query.data]);
  return {
    ...query,
    posts,
    loadOlder: () => {
      if (!query.isFetchingNextPage && query.hasNextPage) void query.fetchNextPage();
    },
    refresh: () => void query.refetch(),
  };
}

/** Rewriting your own post: the words, and who can see it. */
export function useEditPost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { postId: number; body?: string; audience?: 'everyone' | 'connections' | 'private' }) =>
      service.editPost(input),
    onSuccess: (post) => {
      qc.setQueryData(keys.post(post.id), post);
      postsChanged(qc);
    },
  });
}

export const useCloseOnes = () =>
  useQuery({ queryKey: keys.closeOnes, queryFn: () => service.closeOnes(), staleTime: 30_000 });

/** Whether you keep this member close, whether they keep you, and the counts. */
export const useKeepState = (memberId: number, enabled = true) =>
  useQuery({
    queryKey: keys.keep(memberId),
    queryFn: () => service.keepState(memberId),
    enabled: enabled && Number.isFinite(memberId),
    staleTime: 30_000,
  });

/** Polls lightweight counters; pauses while the app is backgrounded. */
export function useBadges(enabled: boolean) {
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setActive(s === 'active'));
    return () => sub.remove();
  }, []);
  return useQuery({
    queryKey: keys.badges,
    queryFn: () => service.badges(),
    enabled,
    refetchInterval: active ? 10_000 : false,
  });
}

/* ---------------------------------------------------------------- mutations */

const setMe = (qc: QueryClient) => (me: Me) => qc.setQueryData(keys.me, me);

export function useUpdateProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Record<string, unknown>) => service.updateProfile(patch),
    onSuccess: (me) => {
      setMe(qc)(me);
      qc.invalidateQueries({ queryKey: keys.discover });
    },
  });
}

export function useUpdatePreferences() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (prefs: Preferences) => service.updatePreferences(prefs),
    onSuccess: (me) => {
      setMe(qc)(me);
      qc.invalidateQueries({ queryKey: keys.discover });
    },
  });
}

/**
 * Changing a handle is server-side: the database owns the format and the
 * "once a day" rule, so the app just reports what came back.
 */
/**
 * The Flow. Posts do not expire, so this is a normal paginated list rather
 * than a countdown — and it is invalidated whenever anything is posted.
 */
export function useFlow(limit = 20) {
  /*
   * An infinite query, not a query keyed on "after".
   *
   * It used to be a plain `useQuery` whose key included the cursor, which means
   * loading the next page *replaced* the data with that page instead of adding to
   * it: scroll down in Home and the list you were reading was swapped for older
   * posts, which looks exactly like everything disappearing. The pages have to
   * accumulate, and the cursor has to come from the server, so both are now the
   * query's job rather than a piece of component state.
   */
  const query = useInfiniteQuery({
    queryKey: [...keys.flow, 'timeline', limit],
    initialPageParam: null as number | null,
    queryFn: ({ pageParam }) => service.flowFeed(limit, pageParam),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const posts = useMemo<Post[]>(() => pagesToItems<Post>(query.data?.pages), [query.data]);
  return {
    ...query,
    posts,
    loadOlder: () => {
      if (!query.isFetchingNextPage && query.hasNextPage) void query.fetchNextPage();
    },
    refresh: () => void query.refetch(),
  };
}

/**
 * The ranked Flow — the home feed, scored rather than sorted by date.
 *
 * It is an infinite query keyed on a *cursor* rather than an "after this id",
 * because a ranked page has no stable column to page on: the order is the score,
 * and the server hands back the exact point to resume from. `postRankedFlow`
 * keeps the pages in order and hands `loadOlder` the cursor of the last one.
 *
 * `keys.flow` is shared with the timeline hook on purpose: posting a post
 * invalidates both, so a new post appears at the top of whichever feed is open.
 */
/** What the week is talking about — one trending term per video. */
export function useFlowSuggestions(): { postId: number; term: string; score?: number }[] {
  const query = useQuery({
    queryKey: ['flowSuggestions'],
    queryFn: () => service.flowSuggest(),
    staleTime: 120_000,
  });
  return query.data ?? [];
}

export function useRankedFlow(limit = 8) {
  const query = useInfiniteQuery({
    queryKey: [...keys.flow, 'ranked', limit],
    initialPageParam: null as FlowCursor | null,
    queryFn: ({ pageParam }) => service.rankedFlow(limit, pageParam),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const posts = useMemo<RankedPost[]>(
    () => (query.data?.pages ?? []).flatMap((p) => p.items),
    [query.data],
  );
  return {
    ...query,
    posts,
    loadOlder: () => {
      if (!query.isFetchingNextPage && query.hasNextPage) void query.fetchNextPage();
    },
    refresh: () => void query.refetch(),
    // The screen asks for `isRefetching` to drive the pull-to-refresh spinner;
    // on an infinite query the equivalent is the background refetch of page one.
    isRefetching: query.isRefetching,
    isFetching: query.isFetching || query.isFetchingNextPage,
  };
}

/**
 * Reports how long a post was in front of the reader. Never throws and never
 * blocks: telemetry that can break a feed is worse than no telemetry.
 */
export function usePostDwell() {
  return useCallback((postId: number, dwellMs: number, completed: boolean, position: number | null) => {
    void service.recordPostView(postId, dwellMs, completed, position).catch(() => undefined);
  }, []);
}

/**
 * A deliberate act on a post, reported as ranking signal in addition to whatever
 * it did to the post itself. "Not interested" is the one that changes what you
 * see next, so it is reported even if the rest is throttled.
 */
export function usePostSignal() {
  return useCallback((postId: number, kind: 'like' | 'comment' | 'save' | 'share' | 'hide') => {
    void service.recordPostFeedback(postId, kind).catch(() => undefined);
  }, []);
}

export function useCreatePost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof service.createPost>[0]) => service.createPost(input),
    onSuccess: () => {
      postsChanged(qc);
      void qc.invalidateQueries({ queryKey: keys.me });
    },
  });
}

export function useDeletePost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (postId: number) => service.deletePost(postId),
    onSuccess: () => postsChanged(qc),
  });
}

/**
 * Give a reaction, or take it back.
 *
 * The mark has to answer the tap, not the network. It used to change only when
 * the feed came back with the server's answer, so a tap on a slow connection —
 * which is most of them — looked like a dead button, and people tapped again.
 * The cached copies of the post are therefore rewritten at once (every list it
 * appears in, and its own view), the server's answer corrects the guess, and a
 * failure puts the previous copies back exactly.
 */
export function useReactToPost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postId, liked, kind }: { postId: number; liked: boolean; kind?: ReactionKind }) =>
      service.reactToPost(postId, liked, kind),
    onMutate: ({ postId, liked, kind }) => {
      const touched = patchCachedPost(qc, postId, (post) => {
        const had = !!(post.myReaction ?? (post.liked ? 'crush' : null));
        const count = Math.max(0, (post.likeCount ?? 0) + (liked ? (had ? 0 : 1) : had ? -1 : 0));
        return {
          ...post,
          liked,
          myReaction: liked ? ((kind ?? post.myReaction ?? 'crush') as ReactionKind) : null,
          likeCount: count,
        };
      });
      return { touched };
    },
    onError: (_e, _v, ctx) => {
      for (const [key, data] of ctx?.touched ?? []) qc.setQueryData(key, data);
    },
    onSuccess: (result, vars) => {
      // The server is the truth: it may refuse a reaction on your own post, or
      // count a row that another device already added.
      patchCachedPost(qc, vars.postId, (post) => ({
        ...post,
        liked: !!result.myReaction,
        myReaction: result.myReaction,
        likeCount: result.likeCount ?? post.likeCount,
      }));
      postsChanged(qc);
      void qc.invalidateQueries({ queryKey: keys.post(vars.postId) });
    },
  });
}

/**
 * Rewrite one post wherever it is already on screen.
 *
 * A saved flag and a fresh reaction are both things the eye should see before
 * the network answers, but a post is never in just one place: it is the post
 * view (a `Post` under `keys.post`), and it is also a row inside every feed page
 * that happens to be cached. Patching only the post view would leave the same
 * post un-saved one back-step away.
 *
 * Returns the entries it changed so `onError` can put exactly those back —
 * restoring from a full snapshot of the cache would also discard anything else
 * that settled while the request was in flight.
 */
type PostListPage = { items?: Post[] };

function patchCachedPost(
  qc: QueryClient,
  postId: number,
  update: (post: Post) => Post,
): Array<[readonly unknown[], unknown]> {
  const touched: Array<[readonly unknown[], unknown]> = [];
  const apply = (post: Post | undefined) =>
    post && post.id === postId ? update(post) : post;

  const singleKey = keys.post(postId);
  const single = qc.getQueryData<Post>(singleKey);
  if (single && single.id === postId) {
    touched.push([singleKey, single]);
    qc.setQueryData(singleKey, update(single));
  }

  for (const query of qc.getQueryCache().findAll({ predicate: (q) => isPostListKey(q.queryKey) })) {
    const data = qc.getQueryData<PostListPage | Post[]>(query.queryKey);
    if (!data) continue;
    if (Array.isArray(data)) {
      if (!data.some((p) => p?.id === postId)) continue;
      touched.push([query.queryKey, data]);
      qc.setQueryData(query.queryKey, data.map((p) => apply(p) as Post));
    } else if (Array.isArray(data.items) && data.items.some((p) => p?.id === postId)) {
      touched.push([query.queryKey, data]);
      qc.setQueryData(query.queryKey, { ...data, items: data.items.map((p) => apply(p) as Post) });
    }
  }

  return touched;
}

/** Every cached query whose payload is a page of posts under `items`. */
const POST_LIST_HEADS = ['flow', 'public-flow', 'crushes-feed', 'circle-feed', 'space-posts', 'saved-posts'] as const;

function isPostListKey(key: readonly unknown[]): boolean {
  return POST_LIST_HEADS.includes(key[0] as (typeof POST_LIST_HEADS)[number]);
}

/**
 * Keep a post for later. Silent: the author is never told.
 *
 * Optimistic, because keeping is a private, reversible whim: the bookmark should
 * fill under the finger. The server's answer replaces the guess on success, and
 * a failure puts the bookmark back rather than leaving a lie on screen.
 */
export function useSavePost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postId, saved }: { postId: number; saved: boolean }) => service.savePost(postId, saved),
    onMutate: ({ postId, saved }) => {
      const touched = patchCachedPost(qc, postId, (post) => ({ ...post, saved }));
      return { touched };
    },
    onError: (_e, _v, ctx) => {
      for (const [key, data] of ctx?.touched ?? []) qc.setQueryData(key, data);
    },
    onSuccess: (result, vars) => {
      // The server may disagree (a post whose audience just narrowed comes back
      // unsaved), so the guess is corrected from the answer before the refetch.
      patchCachedPost(qc, vars.postId, (post) => ({ ...post, saved: result.saved }));
      void qc.invalidateQueries({ queryKey: keys.post(vars.postId) });
    },
  });
}

/**
 * Repost/undo is optimistic for the same reason Pick and Crush are: the mark
 * must answer a thumb immediately, while the relationship itself is created or
 * removed atomically by the server. A failed request restores every cached copy
 * of the canonical post, including the profile grid.
 */
export function useRepostPost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postId, reposted }: { postId: number; reposted: boolean }) =>
      service.repostPost(postId, reposted),
    onMutate: ({ postId, reposted }) => {
      const touched = patchCachedPost(qc, postId, (post) => {
        const was = !!post.reposted;
        return {
          ...post,
          reposted,
          repostCount: optimisticRepostCount(post.repostCount, was, reposted),
        };
      });
      return { touched };
    },
    onError: (_e, _v, ctx) => {
      for (const [key, data] of ctx?.touched ?? []) qc.setQueryData(key, data);
    },
    onSuccess: (result, vars) => {
      patchCachedPost(qc, vars.postId, (post) => ({
        ...post,
        reposted: result.reposted,
        repostCount: result.repostCount,
        repostedBy: result.repostedBy ?? post.repostedBy ?? null,
        repostedAt: result.repostedAt ?? post.repostedAt ?? null,
      }));
      postsChanged(qc);
      void qc.invalidateQueries({ queryKey: keys.post(vars.postId) });
    },
  });
}

/**
 * The saved drawer, newest save first.
 *
 * `keys.savedPosts` was already listed in `POST_LIST_HEADS`, so un-saving a post
 * from this list repaints the list itself rather than leaving a stale row.
 */
/**
 * Crushes: a post feed of the people you share a Crush with, and you.
 *
 * The paging used to be a single query whose cursor was a piece of state: when
 * the list reached its end it asked for the older page and *replaced* what was
 * on screen with it — so scrolling did not reveal older posts, it swapped the
 * feed for a different one, and anything you had been reading vanished. Pages
 * accumulate now, in the order the server ranked them.
 */
export function useCrushesFeed(limit = 20) {
  /* The Crush feed is algorithmic now: `flow_ranked_feed` scores every post by
     engagement velocity (comments count triple), affinity with the authors you
     actually interact with, recency, an explore bonus for the unseen, and a
     per-author diversity brake. The cursor moved from a bare id to the score
     the ranking produced, so paging stays honest through the new order. */
  const query = useInfiniteQuery({
    queryKey: [...keys.crushesFeed, limit],
    initialPageParam: null as FlowCursor | null,
    queryFn: ({ pageParam }) => service.rankedFlow(limit, pageParam),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    /*
     * Crushes is everyone's posts, so it changes without this member doing
     * anything. Publishing invalidates it (postsChanged), but somebody *else*
     * publishing cannot invalidate anything on this phone — so the page is
     * refreshed quietly on the same rhythm the rest of the app already keeps for
     * live surfaces, and a member who leaves it open is not reading yesterday.
     */
    staleTime: 20_000,
    refetchInterval: 60_000,
  });
  const posts = useMemo<Post[]>(() => pagesToItems<Post>(query.data?.pages), [query.data]);
  return {
    ...query,
    posts,
    loadOlder: () => {
      if (!query.isFetchingNextPage && query.hasNextPage) void query.fetchNextPage();
    },
    refresh: () => void query.refetch(),
  };
}

export function useSavedPosts(limit = 20) {
  // Picked had the same fault as Home: scrolling replaced the page, so a saved
  // list emptied the moment you reached the bottom of it.
  const query = useInfiniteQuery({
    queryKey: [...keys.savedPosts, limit],
    initialPageParam: null as number | null,
    queryFn: ({ pageParam }) => service.savedPosts(limit, pageParam),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const posts = useMemo<Post[]>(() => pagesToItems<Post>(query.data?.pages), [query.data]);
  return {
    ...query,
    posts,
    loadOlder: () => {
      if (!query.isFetchingNextPage && query.hasNextPage) void query.fetchNextPage();
    },
    refresh: () => void query.refetch(),
  };
}

/**
 * Like a comment. The count and the heart come back from the same call.
 *
 * Optimistic for the same reason, and it moves the count with the heart: a
 * heart that fills while the number stays put reads as broken. The result
 * overwrites both, so a double tap that races itself settles on the truth.
 */
export function useLikePostComment(postId: number) {
  const qc = useQueryClient();
  const key = keys.postComments(postId);
  return useMutation({
    mutationFn: ({ commentId, liked }: { commentId: number; liked: boolean }) =>
      service.likePostComment(commentId, liked),
    onMutate: ({ commentId, liked }) => {
      const before = qc.getQueryData<{ items: PostComment[] }>(key);
      if (before?.items) {
        qc.setQueryData(key, {
          ...before,
          items: before.items.map((c) =>
            c.id === commentId
              ? { ...c, liked, likeCount: Math.max(0, (c.likeCount ?? 0) + (liked ? 1 : -1)) }
              : c,
          ),
        });
      }
      return { before };
    },
    onError: (_e, _v, ctx) => {
      if (ctx?.before) qc.setQueryData(key, ctx.before);
    },
    onSuccess: (result, vars) => {
      const current = qc.getQueryData<{ items: PostComment[] }>(key);
      if (current?.items) {
        qc.setQueryData(key, {
          ...current,
          items: current.items.map((c) =>
            c.id === vars.commentId ? { ...c, liked: result.liked, likeCount: result.likeCount } : c,
          ),
        });
      }
      void qc.invalidateQueries({ queryKey: key });
    },
  });
}

/**
 * Give a comment one of the seven reactions.
 *
 * Optimistic in the same shape as the old like: the row redraws on the tap, and
 * a failure puts the previous values back. The difference is that this one
 * carries a kind, so replacing a reaction and taking one back are the same call
 * with a different answer from the server.
 */
export function useReactToComment(postId: number) {
  const qc = useQueryClient();
  const key = keys.postComments(postId);
  type Vars = { commentId: number; kind: ReactionKind };
  return useMutation({
    mutationFn: ({ commentId, kind }: Vars) => service.reactToComment(commentId, kind),
    onMutate: ({ commentId, kind }: Vars) => {
      const before = qc.getQueryData<{ items: PostComment[] }>(key);
      if (before?.items) {
        qc.setQueryData(key, {
          ...before,
          items: before.items.map((c) => {
            if (c.id !== commentId) return c;
            // Same kind again is an undo; a different one replaces, and the
            // count only moves when the row was empty or is going away.
            const clearing = c.myReaction === kind;
            const gain = c.myReaction ? (clearing ? -1 : 0) : 1;
            return {
              ...c,
              myReaction: clearing ? null : kind,
              liked: !clearing,
              likeCount: Math.max(0, (c.likeCount ?? 0) + gain),
            };
          }),
        });
      }
      return { before };
    },
    onError: (_e: unknown, _v: Vars, ctx?: { before?: { items: PostComment[] } }) => {
      if (ctx?.before) qc.setQueryData(key, ctx.before);
    },
    onSuccess: (result: { myReaction: ReactionKind | null; likeCount: number }, vars: Vars) => {
      const current = qc.getQueryData<{ items: PostComment[] }>(key);
      if (current?.items) {
        qc.setQueryData(key, {
          ...current,
          items: current.items.map((c) =>
            c.id === vars.commentId
              ? { ...c, myReaction: result.myReaction, liked: !!result.myReaction, likeCount: result.likeCount }
              : c,
          ),
        });
      }
    },
  });
}

/** One post, fetched directly so a post view never depends on the post
 * still sitting in the current feed page. */
export function usePost(postId: number | null) {
  return useQuery({
    queryKey: keys.post(postId ?? 0),
    queryFn: () => service.loadPost(postId as number),
    enabled: postId !== null,
  });
}

/** A sound page: the sound, its owner, and the clips on it. */
export function useSoundPage(soundId: number | null) {
  return useQuery({
    queryKey: ['soundPage', soundId ?? 0],
    queryFn: () => service.soundPage(soundId as number),
    enabled: soundId !== null,
  });
}

/** The people who reacted to a post — the Likes tab over a post. */
export function usePostLikers(postId: number | null) {
  return useQuery({
    queryKey: ['postLikers', postId ?? 0],
    queryFn: () => service.postLikers(postId as number),
    enabled: postId !== null,
  });
}

export function usePostComments(postId: number | null) {
  return useQuery({
    queryKey: keys.postComments(postId ?? 0),
    queryFn: () => service.postComments(postId as number),
    enabled: postId !== null,
  });
}

/** A comment on the post, or a reply when `parentId` is given. */
export type CommentInput = string | { body: string; parentId?: number | null };

export function useCommentOnPost(postId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CommentInput) => {
      const body = typeof input === 'string' ? input : input.body;
      const parentId = typeof input === 'string' ? null : input.parentId ?? null;
      return service.commentOnPost(postId, body, parentId);
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.postComments(postId) });
      void qc.invalidateQueries({ queryKey: keys.flow });
    },
  });
}

export function useDeletePostComment(postId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (commentId: number) => service.deletePostComment(commentId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.postComments(postId) });
      void qc.invalidateQueries({ queryKey: keys.flow });
    },
  });
}

/* ------------------------------------------------------ keep close, circles */

export function useKeepClose() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (memberId: number) => service.keepClose(memberId),
    onSuccess: (state, memberId) => {
      qc.setQueryData(keys.keep(memberId), state);
      void qc.invalidateQueries({ queryKey: keys.closeOnes });
      void qc.invalidateQueries({ queryKey: ['space-relationship-stats'] });
      void qc.invalidateQueries({ queryKey: ['space-relationship-people'] });
    },
  });
}

export function useLetGo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (memberId: number) => service.letGo(memberId),
    onSuccess: (_r, memberId) => {
      void qc.invalidateQueries({ queryKey: keys.keep(memberId) });
      void qc.invalidateQueries({ queryKey: keys.closeOnes });
      void qc.invalidateQueries({ queryKey: ['space-relationship-stats'] });
      void qc.invalidateQueries({ queryKey: ['space-relationship-people'] });
    },
  });
}

/** The Circles on somebody's Space. Keyed by member, not by circle. */
export const useMemberCircles = (memberId: number | null) =>
  useQuery({
    queryKey: ['member-circles', memberId],
    queryFn: () => service.memberCircles(memberId as number),
    enabled: memberId !== null,
    staleTime: 30_000,
  });

export function useCreateCircle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof service.createCircle>[0]) => service.createCircle(input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.circles }),
  });
}

export function useRenameCircle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ circleId, name }: { circleId: number; name: string }) => service.renameCircle(circleId, name),
    onSuccess: (_r, { circleId }) => {
      void qc.invalidateQueries({ queryKey: keys.circles });
      void qc.invalidateQueries({ queryKey: keys.circle(circleId) });
    },
  });
}

export function useDeleteCircle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (circleId: number) => service.deleteCircle(circleId),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.circles }),
  });
}

export function useAddCircleMember() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ circleId, memberId }: { circleId: number; memberId: number }) =>
      service.addCircleMember(circleId, memberId),
    onSuccess: (_r, { circleId }) => void qc.invalidateQueries({ queryKey: keys.circle(circleId) }),
  });
}

export function useRemoveCircleMember() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ circleId, memberId }: { circleId: number; memberId: number }) =>
      service.removeCircleMember(circleId, memberId),
    onSuccess: (_r, { circleId }) => {
      void qc.invalidateQueries({ queryKey: keys.circle(circleId) });
      void qc.invalidateQueries({ queryKey: keys.circles });
    },
  });
}

export function useLeaveCircle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (circleId: number) => service.leaveCircle(circleId),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.circles });
      void qc.invalidateQueries({ queryKey: ['circle-feed'] });
    },
  });
}

export function useCreateCirclePost() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof service.createPost>[0]) => service.createPost(input),
    onSuccess: (_r, input) => {
      if (input.circleId) void qc.invalidateQueries({ queryKey: keys.circleFeed(input.circleId) });
      void qc.invalidateQueries({ queryKey: keys.flow });
      void qc.invalidateQueries({ queryKey: keys.me });
    },
  });
}

export function useSendCircleMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: Parameters<typeof service.sendCircleMessage>[0]) => service.sendCircleMessage(input),
    onSuccess: (_r, input) => {
      void qc.invalidateQueries({ queryKey: keys.circleMessages(input.circleId) });
      void qc.invalidateQueries({ queryKey: keys.circles });
    },
  });
}

/** Marks the room read as you look at it. */
export function useReadCircle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (circleId: number) => service.readCircle(circleId),
    onSuccess: (_r, circleId) => void qc.invalidateQueries({ queryKey: keys.circle(circleId) }),
  });
}

export function useSetUsername() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (username: string) => service.setUsername(username),
    onSuccess: (username) => {
      const prev = qc.getQueryData<Me>(keys.me);
      if (prev) qc.setQueryData<Me>(keys.me, { ...prev, profile: { ...prev.profile, username } });
    },
    onSettled: () => qc.invalidateQueries({ queryKey: keys.me }),
  });
}

export function useUpdatePrivacy() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<Privacy>) => service.updatePrivacy(patch),
    onMutate: async (patch) => {
      // Toggles feel instant; we roll back if the backend disagrees.
      const prev = qc.getQueryData<Me>(keys.me);
      if (prev) qc.setQueryData<Me>(keys.me, { ...prev, privacy: { ...prev.privacy, ...patch } });
      return { prev };
    },
    onError: (_e, _p, ctx) => ctx?.prev && qc.setQueryData(keys.me, ctx.prev),
    onSuccess: setMe(qc),
  });
}

export function useUpdateNotificationSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Partial<NotificationSettings>) => service.updateNotificationSettings(patch),
    onMutate: async (patch) => {
      const prev = qc.getQueryData<Me>(keys.me);
      if (prev) qc.setQueryData<Me>(keys.me, { ...prev, notifications: { ...prev.notifications, ...patch } });
      return { prev };
    },
    onError: (_e, _p, ctx) => ctx?.prev && qc.setQueryData(keys.me, ctx.prev),
    onSuccess: setMe(qc),
  });
}

export function useSetSpaceBanner(viewerId?: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: service.setSpaceBanner,
    onSuccess: (bannerUrl) => {
      if (viewerId) qc.setQueryData(keys.spaceBanner(viewerId, viewerId), bannerUrl);
    },
    onSettled: () => {
      if (viewerId) void qc.invalidateQueries({ queryKey: keys.spaceBanner(viewerId, viewerId) });
    },
  });
}

export function useUploadPhoto() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ uri, mimeType }: { uri: string; mimeType?: string }) => service.uploadPhoto(uri, mimeType),
    onSuccess: setMe(qc),
  });
}

export function useDeletePhoto() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: number) => service.deletePhoto(id), onSuccess: setMe(qc) });
}

export function useReorderPhotos() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (ids: number[]) => service.reorderPhotos(ids), onSuccess: setMe(qc) });
}

function removeFromDiscover(qc: QueryClient, id: number) {
  qc.setQueryData<DiscoverPage>(keys.discover, (page) =>
    page ? { ...page, items: page.items.filter((p) => p.id !== id), total: Math.max(0, page.total - 1) } : page,
  );
}

export function useCrush() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, deep, note }: { id: number; deep?: boolean; note?: string }) =>
      service.crush(id, { deep, note }),
    onSuccess: (_res, { id }) => {
      removeFromDiscover(qc, id);
      addUpChanged(qc, id);
    },
  });
}

/**
 * Answering a request.
 *
 * Accept, decline and cancel all change the same three things — the pair, the
 * person's Space, and the Crushes lists — so they invalidate them the same way.
 * A request answered in one place must not still be a request in another.
 */
function addUpChanged(qc: QueryClient, id: number) {
  void qc.invalidateQueries({ queryKey: ['space-relationship-stats'] });
  void qc.invalidateQueries({ queryKey: ['space-relationship-people'] });
  void qc.invalidateQueries({ queryKey: keys.crushes });
  void qc.invalidateQueries({ queryKey: keys.user(id) });
  void qc.invalidateQueries({ queryKey: keys.discover });
  void qc.invalidateQueries({ queryKey: keys.me });
  void qc.invalidateQueries({ queryKey: keys.badges });
  void qc.invalidateQueries({ queryKey: keys.conversations });
  postsChanged(qc);
}

export function useAcceptAddUp() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => service.acceptAddUp(id),
    onSuccess: (_r, id) => addUpChanged(qc, id),
  });
}

export function useDeclineAddUp() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => service.declineAddUp(id),
    onSuccess: (_r, id) => addUpChanged(qc, id),
  });
}

export function useCancelAddUp() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => service.cancelAddUp(id),
    onSuccess: (_r, id) => addUpChanged(qc, id),
  });
}

export function useUndoCrush() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => service.uncrush(id),
    onSuccess: (_r, id) => {
      void qc.invalidateQueries({ queryKey: ['space-relationship-stats'] });
      void qc.invalidateQueries({ queryKey: ['space-relationship-people'] });
      qc.invalidateQueries({ queryKey: keys.crushes });
      qc.invalidateQueries({ queryKey: keys.user(id) });
      qc.invalidateQueries({ queryKey: keys.discover });
    },
  });
}

export function usePass() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => service.pass(id),
    onMutate: (id) => removeFromDiscover(qc, id),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.crushes }),
    onError: () => qc.invalidateQueries({ queryKey: keys.discover }),
  });
}

function invalidateSocial(qc: QueryClient, id: number) {
  removeFromDiscover(qc, id);
  qc.removeQueries({ queryKey: keys.user(id) });
  for (const k of [keys.crushes, keys.conversations, keys.moments, keys.notifications, keys.badges, keys.blocks]) {
    qc.invalidateQueries({ queryKey: k });
  }
}

export function useBlock() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: number) => service.block(id), onSuccess: (_r, id) => invalidateSocial(qc, id) });
}

export function useUnblock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => service.unblock(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.blocks });
      qc.invalidateQueries({ queryKey: keys.discover });
    },
  });
}

export function useReport() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: { id: number; reason: string; details?: string; context?: string; alsoBlock?: boolean }) =>
      service.report(id, body),
    onSuccess: (res, { id }) => res.blocked && invalidateSocial(qc, id),
  });
}

export function useRemoveConnection() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: number) => service.removeConnection(id), onSuccess: (_r, id) => invalidateSocial(qc, id) });
}

export function useOpenConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: number) => service.openConversation(userId),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.conversations }),
  });
}

export function useMarkNotificationsRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { ids?: number[]; kinds?: string[] } = {}) => service.markNotificationsRead(body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.notifications });
      qc.invalidateQueries({ queryKey: keys.badges });
    },
  });
}

export function useMomentReaction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, kind }: { id: number; kind: string | null }) => service.reactToMoment(id, kind),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.moments }),
  });
}

/* ------------------------------------------------------------------- chat */

/**
 * The safety net behind the conversation channel.
 *
 * While the channel is live, messages do not wait for this. It exists for the
 * cases a socket cannot cover: a phone that slept, a network that changed, a
 * broadcast lost in flight. Twenty seconds is slow enough to be free and fast
 * enough that a dropped signal is never a lost Whisper.
 */
const SAFETY_POLL_MS = 20_000;

/**
 * Conversation state: initial page, incremental polling for new messages,
 * paging back through history, and optimistic sends with retry.
 */
/** Sends one message into a thread without mounting the thread — the share
 *  sheet uses this, and so does anything else that posts on somebody's behalf. */
export function useSendMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ conversationId, draft }: { conversationId: number; draft: SendDraft }) =>
      service.sendMessage(conversationId, draft),
    onSuccess: (_m, v) => {
      void qc.invalidateQueries({ queryKey: keys.conversation(v.conversationId) });
      void qc.invalidateQueries({ queryKey: keys.conversations });
    },
  });
}

/**
 * A Whisper, live.
 *
 * The old implementation asked the server "anything new?" every three seconds
 * for as long as the screen was open. That is not a conversation, it is a
 * queue — and it made typing, recording and presence impossible, because there
 * was nothing to say them over.
 *
 * Now the thread has a private channel (`lib/whisperLive.ts`), and the channel
 * carries signals only: "something new", "I have it", "I read it", "I am
 * typing", "I am recording", "I am here". Messages still arrive through
 * `get_messages`, so every audience, block and receipt rule keeps applying.
 *
 * A slow poll stays behind it — `SAFETY_POLL_MS` — because a socket can be
 * asleep, a phone can change networks, and losing a message is not an acceptable
 * failure mode for a Whisper. It is a safety net, not the mechanism: while the
 * channel is live, new messages land in well under a second.
 */
import { loadCachedMessages, mergeCached, saveCachedMessages, tombstoneMessage } from '../lib/chatStore';

export function useChat(conversationId: number) {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [presence, setPresence] = useState<PeerPresence | null>(null);
  const [live, setLive] = useState<WhisperLiveStatus>('connecting');
  const [peerHere, setPeerHere] = useState(false);
  const [peerTypingAt, setPeerTypingAt] = useState(0);
  const [peerRecordingAt, setPeerRecordingAt] = useState(0);
  const lastIdRef = useRef(0);
  const lastReadRef = useRef<number | null>(null);
  const liveRef = useRef<WhisperLive | null>(null);
  const presenceRef = useRef<PeerPresence | null>(null);
  const messagesRef = useRef<Message[]>([]);
  messagesRef.current = messages;

  /* ------------------------------------------------------------ receipts */

  const markRead = useCallback(() => {
    const peers = presenceRef.current;
    service.markConversationRead(conversationId).then(() => {
      // The tick the sender sees comes from the channel, not from a poll — and
      // only when both of them have left read receipts on.
      if (peers?.receipts) liveRef.current?.read(lastIdRef.current);
      qc.invalidateQueries({ queryKey: keys.badges });
      qc.invalidateQueries({ queryKey: keys.conversations });
    }).catch(() => {});
  }, [conversationId, qc]);

  /**
   * Delivery: a weaker claim than reading, and a separate call.
   *
   * It is worth making because "Sent" without "Delivered" cannot tell you the
   * difference between a message that is on their phone and a message that is
   * sitting in a queue — and that difference is the whole reason to look.
   */
  const markDelivered = useCallback(async (upTo: number) => {
    try {
      const res = await service.markMessagesDelivered(conversationId, upTo > 0 ? upTo : undefined);
      if (res.count > 0 && res.upTo > 0) liveRef.current?.delivered(res.upTo);
    } catch {
      /* the next open, or the poll, will try again */
    }
  }, [conversationId]);

  const applyReadState = useCallback((lastReadMine: number | null) => {
    lastReadRef.current = lastReadMine;
    if (!lastReadMine) return;
    setMessages((prev) => prev.map((m) => (m.mine && !m.readAt && m.id <= lastReadMine ? { ...m, readAt: Date.now() } : m)));
  }, []);

  /* ------------------------------------------------------------ fetching */

  const absorb = useCallback((incoming: Message[]) => {
    if (!incoming.length) return;
    const highest = incoming[incoming.length - 1].id;
    lastIdRef.current = Math.max(lastIdRef.current, highest);
    setMessages((prev) => {
      const known = new Set(prev.map((m) => m.id));
      const fresh = incoming.filter((m) => !known.has(m.id));
      return fresh.length ? [...prev, ...fresh] : prev;
    });
    if (incoming.some((m) => !m.mine)) {
      void markDelivered(highest);
      markRead();
    }
  }, [markDelivered, markRead]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const cached = await loadCachedMessages<Message>(me?.id ?? null, conversationId);
      if (cached.length) setMessages(cached);
      const res = await service.getMessages(conversationId, { limit: 40 });
      setMessages(mergeCached(cached, res.items));
      setHasMore(res.hasMore);
      lastIdRef.current = res.items.length ? res.items[res.items.length - 1].id : 0;
      void markDelivered(lastIdRef.current);
      markRead();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [conversationId, markDelivered, markRead, me?.id]);

  useEffect(() => {
    load();
  }, [load]);

  /* The phone's copy, kept in step — what "messages don't expire on the APK"
     actually means: they live here until the app goes or another phone signs
     in, and the server is only the relay. */
  useEffect(() => {
    void saveCachedMessages(me?.id ?? null, conversationId, messages);
  }, [messages, conversationId, me?.id]);

  /** One incremental fetch. Used by the channel, the poll and the reconnect. */
  const catchUp = useCallback(async () => {
    try {
      const res = await service.getMessages(conversationId, { after: lastIdRef.current });
      absorb(res.items);
      if (res.lastReadMine !== lastReadRef.current) applyReadState(res.lastReadMine);
    } catch {
      /* transient; the next nudge retries */
    }
  }, [absorb, applyReadState, conversationId]);

  /* ------------------------------------------------------------- presence */

  useEffect(() => {
    let cancelled = false;
    service.peerPresence(conversationId).then((p) => {
      if (cancelled) return;
      presenceRef.current = p;
      setPresence(p);
      liveRef.current?.setPresence(p.announce);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [conversationId]);

  /* --------------------------------------------------------------- channel */

  useEffect(() => {
    if (!Number.isFinite(conversationId) || conversationId <= 0) return;
    const chat = openWhisperLive({
      conversationId,
      myId: me?.id ?? null,
      announcePresence: presenceRef.current?.announce ?? false,
      events: {
        onNewMessage: () => void catchUp(),
        // A removal is not something catchUp can find — it asks for ids after
        // the newest, and a deletion has no id to be after.
        onMessageDeleted: (id) => setMessages((prev) => prev.filter((m) => m.id !== id)),
        onDelivered: (upTo) => setMessages((prev) => applyUpTo(prev, upTo, 'deliveredAt')),
        onRead: (upTo) => setMessages((prev) => applyUpTo(prev, upTo, 'readAt')),
        onTyping: (at) => setPeerTypingAt(at),
        onRecording: (at) => setPeerRecordingAt(at),
        onPeerHere: (here) => setPeerHere(here),
        onStatus: (s) => {
          setLive(s);
          // A channel that has just come back may have missed things. Catching
          // up on arrival is the difference between "live" and "caught up".
          if (s === 'live') void catchUp();
        },
      },
    });
    liveRef.current = chat;
    return () => {
      chat.close();
      liveRef.current = null;
      setPeerHere(false);
    };
  }, [catchUp, conversationId, me?.id]);

  /* ---------------------------------------------------------- safety poll */

  useEffect(() => {
    if (loading || error) return;
    let cancelled = false;
    const tick = () => {
      if (cancelled) return;
      if (AppState.currentState !== 'active') return;
      void catchUp();
    };
    const timer = setInterval(tick, SAFETY_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [catchUp, error, loading]);

  /*
   * Backgrounding the app is a statement about presence: you are not here. So
   * the presence we announce stops with it, and starts again on return — the
   * same rule the badges poll already follows, for the same reason.
   */
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      const active = state === 'active';
      liveRef.current?.setPresence(active && (presenceRef.current?.announce ?? false));
      if (!active) liveRef.current?.typing(false);
      if (active) void catchUp();
    });
    return () => sub.remove();
  }, [catchUp]);

  /* Typing and recording expire on their own: a dropped socket must not leave
     somebody "typing" for the rest of the evening. */
  const typingLive = stillTyping(peerTypingAt);
  const recordingLive = stillTyping(peerRecordingAt);
  useEffect(() => {
    if (!typingLive && !recordingLive) return;
    const t = setInterval(() => {
      setPeerTypingAt((at) => (stillTyping(at) ? at : 0));
      setPeerRecordingAt((at) => (stillTyping(at) ? at : 0));
    }, 1000);
    return () => clearInterval(t);
  }, [recordingLive, typingLive]);

  /* -------------------------------------------------------------- sending */

  const loadOlder = useCallback(async () => {
    if (!hasMore || loadingMore || !messages.length) return;
    setLoadingMore(true);
    try {
      const firstId = messages.find((m) => m.id > 0)?.id;
      const res = await service.getMessages(conversationId, { before: firstId, limit: 40 });
      setMessages((prev) => [...res.items, ...prev]);
      setHasMore(res.hasMore);
    } finally {
      setLoadingMore(false);
    }
  }, [conversationId, hasMore, loadingMore, messages]);

  type Draft = service.SendDraft;

  const send = useCallback(
    async (draft: Draft, retryLocalId?: string) => {
      const localId = retryLocalId || `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const optimistic: Message = {
        id: -Date.now(),
        localId,
        conversationId,
        senderId: 0,
        mine: true,
        kind: draft.kind,
        body: draft.kind === 'text' ? draft.body : draft.kind === 'call' ? 'Voice call' : '',
        mediaUrl: draft.kind === 'photo' || draft.kind === 'voice' || draft.kind === 'video' ? draft.uri : null,
        meta: {
          ...(draft.kind === 'sticker'
            ? { sticker: draft.sticker }
            : draft.kind === 'voice' || draft.kind === 'video'
              ? { duration: draft.duration }
              : draft.kind === 'call'
                ? { channel: draft.channel }
                : {}),
          ...(draft.replyQuote ? { replyTo: draft.replyQuote } : {}),
        },
        createdAt: Date.now(),
        readAt: null,
        deliveredAt: null,
        reactions: [],
        pending: true,
      };
      setMessages((prev) => (retryLocalId ? prev.map((m) => (m.localId === localId ? optimistic : m)) : [...prev, optimistic]));
      try {
        const saved = await service.sendMessage(conversationId, draft);
        lastIdRef.current = Math.max(lastIdRef.current, saved.id);
        setMessages((prev) => {
          const without = prev.filter((m) => m.id !== saved.id);
          return without.map((m) => (m.localId === localId ? saved : m));
        });
        // The server has it: tell the other phone rather than waiting for it to
        // ask. Content-free — the id is the whole payload.
        liveRef.current?.announce(saved.id);
        // Typing ends when the message begins.
        liveRef.current?.typing(false);
        qc.invalidateQueries({ queryKey: keys.conversations });
        return { ok: true as const };
      } catch (e) {
        setMessages((prev) => prev.map((m) => (m.localId === localId ? { ...m, pending: false, failed: true, meta: { ...m.meta, draft } } : m)));
        return { ok: false as const, error: (e as Error).message };
      }
    },
    [conversationId, qc],
  );

  const discard = useCallback((localId: string) => setMessages((prev) => prev.filter((m) => m.localId !== localId)), []);

  /**
   * Take a Whisper back.
   *
   * Optimistic on purpose: the row vanishing is the whole of what the member
   * asked for, and a spinner over a message they have decided to remove reads as
   * hesitation. If the server refuses, the message comes back where it was —
   * that is the only honest way to report a delete that did not happen.
   */
  const remove = useCallback(
    async (messageId: number): Promise<{ ok: boolean; error?: string }> => {
      const index = messagesRef.current.findIndex((m) => m.id === messageId);
      if (index < 0) return { ok: true };
      const gone = messagesRef.current[index];
      setMessages((prev) => prev.filter((m) => m.id !== messageId));
      try {
        await service.deleteMessage(messageId);
        // Their screen, not just mine.
        liveRef.current?.deleted(messageId);
        qc.invalidateQueries({ queryKey: keys.conversations });
        return { ok: true };
      } catch (e) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === messageId)) return prev;
          const next = [...prev];
          next.splice(Math.min(index, next.length), 0, gone);
          return next;
        });
        return { ok: false, error: (e as Error).message };
      }
    },
    [qc],
  );

  const react = useCallback(async (messageId: number, kind = 'crush') => {
    const updated = await service.reactToMessage(messageId, kind);
    setMessages((prev) => prev.map((m) => (m.id === messageId ? updated : m)));
  }, []);

  /** Call on every keystroke; the channel throttles itself. */
  const typing = useCallback((on: boolean) => liveRef.current?.typing(on), []);

  /** Call when the recorder opens and closes. */
  const recording = useCallback((on: boolean) => liveRef.current?.recording(on), []);

  return {
    messages,
    loading,
    error,
    reload: load,
    hasMore,
    loadOlder,
    loadingMore,
    send,
    discard,
    remove: async (id: number) => {
      // Deleted means deleted: tombstone the id so no cached copy can ever
      // bring it back.
      await tombstoneMessage(me?.id ?? null, conversationId, id);
      return remove(id);
    },
    react,
    typing,
    recording,
    /* Live state, named for what it is. */
    live,
    peerHere,
    peerTyping: typingLive,
    peerRecording: recordingLive,
    presence,
    receipts: presence?.receipts ?? false,
  };
}

export type ChatDraft = Parameters<ReturnType<typeof useChat>['send']>[0];

/* ------------------------------------------------ circles: find, ask, invite */

/**
 * Rooms you could walk into, for the Connections feed.
 *
 * Kept out of `keys.circles` on purpose: this list changes when somebody else's
 * room fills up, not when you do something to one of yours, and it should not be
 * refetched every time you rename a room of your own.
 */
export const useDiscoverCircles = (limit = 6) =>
  useQuery({
    queryKey: ['circles-discover', limit],
    queryFn: () => service.discoverCircles(limit, 0),
    staleTime: 60_000,
  });

/** One room from outside. Refetched after any attempt to get in, so the button
 *  and the truth are never different for longer than the request. */
export const useCirclePreview = (circleId: number | null) =>
  useQuery({
    queryKey: ['circle-preview', circleId],
    queryFn: () => service.circlePreview(circleId as number),
    enabled: circleId !== null,
    staleTime: 15_000,
  });

export const useCircleInvitations = () =>
  useQuery({
    queryKey: ['circle-invitations'],
    queryFn: () => service.myCircleInvitations(),
    staleTime: 30_000,
  });

export const useCircleManage = (circleId: number | null) =>
  useQuery({
    queryKey: ['circle-manage', circleId],
    queryFn: () => service.circleManage(circleId as number),
    enabled: circleId !== null,
    staleTime: 10_000,
  });

export const useCircleInviteCandidates = (circleId: number | null, query = '') =>
  useQuery({
    queryKey: ['circle-invite-candidates', circleId, query],
    queryFn: () => service.circleInviteCandidates(circleId as number, query),
    enabled: circleId !== null,
    staleTime: 20_000,
  });

/** Everything a decision about a room touches: the room, your list, discovery. */
function refreshCircleSurfaces(qc: ReturnType<typeof useQueryClient>, circleId?: number) {
  if (circleId) {
    void qc.invalidateQueries({ queryKey: ['circle-preview', circleId] });
    void qc.invalidateQueries({ queryKey: ['circle-manage', circleId] });
  }
  void qc.invalidateQueries({ queryKey: ['circles-discover'] });
  void qc.invalidateQueries({ queryKey: ['circle-invitations'] });
  void qc.invalidateQueries({ queryKey: keys.circles });
  void qc.invalidateQueries({ queryKey: keys.badges });
  if (circleId) void qc.invalidateQueries({ queryKey: keys.circle(circleId) });
}

export function useJoinCircle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (circleId: number) => service.joinCircle(circleId),
    onSuccess: (_r, circleId) => refreshCircleSurfaces(qc, circleId),
  });
}

export function useSetCircleAccess() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { circleId: number; discoverable: boolean; joinPolicy: Parameters<typeof service.setCircleAccess>[1]['joinPolicy'] }) =>
      service.setCircleAccess(input.circleId, { discoverable: input.discoverable, joinPolicy: input.joinPolicy }),
    onSuccess: (_r, input) => refreshCircleSurfaces(qc, input.circleId),
  });
}

export function useInviteToCircle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { circleId: number; memberId: number }) =>
      service.inviteToCircle(input.circleId, input.memberId),
    onSuccess: (_r, input) => {
      refreshCircleSurfaces(qc, input.circleId);
      /* The candidate list is where "Invited" comes from: without this the row
         keeps offering an invitation that has already been sent. */
      void qc.invalidateQueries({ queryKey: ['circle-invite-candidates'] });
    },
  });
}

export function useRespondCircleInvitation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { invitationId: number; accept: boolean; circleId?: number }) =>
      service.respondCircleInvitation(input.invitationId, input.accept),
    onSuccess: (_r, input) => refreshCircleSurfaces(qc, input.circleId),
  });
}

/** What HolUpp is talking about right now (3-day velocity). Often empty. */
export function useTrendTerms(): TrendTerm[] {
  const q = useQuery({ queryKey: ['holupp', 'trend-terms'], queryFn: () => service.trendTerms(), staleTime: 60_000 });
  return q.data ?? [];
}

/** What this member is into, from account signals only.
 *
 * This deliberately does not read private Whispers. The chat-aware profile is
 * a separate, explicitly enabled surface; see `useChatInterestTerms`. */
export function useInterestTerms(): TrendTerm[] {
  const q = useQuery({ queryKey: ['holupp', 'interest-terms', 'public'], queryFn: () => service.interestTerms(), staleTime: 60_000 });
  return q.data ?? [];
}

/** Chat-aware interests, fetched only after the member opts in. */
export function useChatInterestTerms(enabled: boolean): TrendTerm[] {
  const q = useQuery({
    queryKey: ['holupp', 'interest-terms', 'chat'],
    queryFn: () => service.interestTerms(12, true),
    staleTime: 60_000,
    enabled,
  });
  return enabled ? q.data ?? [] : [];
}

/** Owner-only personalization preferences. */
export function usePersonalizationPrefs() {
  return useQuery({
    queryKey: ['holupp', 'personalization-preferences'],
    queryFn: () => service.personalizationPrefs(),
    staleTime: 60_000,
  });
}

export function useSetPersonalizationChatOptIn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (optIn: boolean) => service.setPersonalizationChatOptIn(optIn),
    onSuccess: (prefs) => {
      qc.setQueryData(['holupp', 'personalization-preferences'], prefs);
      void qc.invalidateQueries({ queryKey: ['holupp', 'interest-terms'] });
      void qc.invalidateQueries({ queryKey: ['flowSuggestions'] });
    },
  });
}
