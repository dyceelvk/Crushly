import React, { useEffect, useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { spaceRelationshipStats, spaceRelationshipPeople, setAddUpListVisibility, setFollowSettings, publicFlow, type AddUpListVisibility } from '../../api/service';
import { formatCount } from '../../lib/counts';
import { SpaceNavigation } from '../../navigation/SpaceNavigation';
import { ActivityIndicator, Modal, NativeScrollEvent, NativeSyntheticEvent, Platform, Pressable, ScrollView, View, useWindowDimensions } from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { CrushIcon } from '../../components/Logo';
import { FollowButton } from '../../components/FollowButton';
import { HomieButton } from '../../components/HomieButton';
import { IdentitySection } from '../../components/IdentityCard';
import { homieStats, homieRequests, recordSpaceView, respondHomie } from '../../api/service';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Txt } from '../../components/Txt';
import { LinkText } from '../../components/LinkText';
import { copySpaceLink, shareSpaceLink } from '../../lib/spaceShareActions';
import { copyProfileLink, shareProfileLink } from '../../lib/profileShareActions';
import { Photo, Avatar, OnlineDot } from '../../components/Photo';
import { Button } from '../../components/Button';
import { IconButton } from '../../components/IconButton';
import { Chip, ChipGroup } from '../../components/Chip';
import { ActionSheet, BottomSheet } from '../../components/BottomSheet';
import { SwipeTabs } from '../../components/SwipeTabs';
import { Tabs } from '../../components/Tabs';
import { useMemberCircles } from '../../api/hooks';
import { resolveTheme } from '../../lib/circleThemes';
import { ThemeTile } from '../../components/ThemePicker';
import { Pill, VerifiedBadge } from '../../components/Badges';
import { LoadingBlock, ErrorState, Skeleton, EmptyState } from '../../components/States';
import { useLayout } from '../../components/Layout';
import { useToast } from '../../components/Toast';
import { useOpenConversation, useSpacePosts, useUser } from '../../api/hooks';
import type { FullProfile, MomentSummary } from '../../api/types';
import { useMemberActions } from '../../state/memberActions';
import { MOMENT_RING_SEEN } from '../../lib/momentRings';
import { joinAction, policyLabel } from '../../lib/circleAccess';
import { useTheme } from '../../theme/ThemeProvider';
import { MomentPreview } from '../moments/Moments';
import { PostCard } from '../../components/feed/PostCard';
import { ClipThumb } from '../../components/ClipThumb';
import { mediaSource } from '../../lib/mediaHost';
import { mediaUrl } from '../../api/client';
import { shownPosts } from '../../lib/features';
import type { Post } from '../../api/types';
import { radius, space } from '../../theme/tokens';
import { intentionLabel, MOMENT_STYLES } from '../../lib/catalog';
import { timeAgo } from '../../lib/format';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { ScreenProps, RootStackParamList } from '../../navigation/types';
import { keys, useMe, useMoments, useMyCircles, useSpaceBanner } from '../../api/hooks';
import type { Me } from '../../api/types';

/**
 * A visitor's Space, and the owner's, from one component.
 *
 * The owner's tab is the same page with the same layout; `mine` is the only
 * thing that differs.
 */
export function UserProfileScreen({ route, navigation }: ScreenProps<'UserProfile'>) {
  return <SpaceScreen memberId={route.params.id} onBack={() => navigation.goBack()} />;
}


/**
 * Your own profile, in the shape a Space is drawn from.
 *
 * `Me` carries your settings and your completion; `FullProfile` carries what a
 * page needs. Rather than teach every part of the layout two shapes, the owner's
 * half is folded into the visitor's — which is what makes it the same page
 * instead of two that happen to look alike.
 *
 * The things that only mean something between two people (a Crush, whether you
 * may message yourself, a distance to yourself) are stated as absent, not faked.
 */
function asFullProfile(me: Me, moments: MomentSummary[]): FullProfile {
  const pr = me.profile;
  return {
    id: me.id,
    name: pr.name,
    username: pr.username || null,
    age: pr.age,
    pronouns: pr.pronouns || null,
    city: pr.city || null,
    verified: me.verification.status === 'verified',
    badgeTier: me.verification.status === 'verified' ? 'verified' : 'none',
    keepsYou: false,
    distance: null,
    online: null,
    activity: null,
    bio: pr.bio,
    intentions: pr.intentions,
    relationshipIntention: pr.relationshipIntention || null,
    interests: pr.interests,
    sharedInterests: [],
    photos: pr.photos,
    crush: {
      sent: false, sentStatus: null, sentDeep: false,
      received: false, receivedStatus: null, receivedDeep: false,
      note: null, respondedAt: null, mutual: false,
    },
    canMessage: false,
    acceptsCrushes: true,
    languages: pr.languages,
    lifestyle: pr.lifestyle,
    messageBlockReason: null,
    moments,
  };
}

/** Diameter of the round face that sits on the cover. */
const FACE = 84;

/**
 * Whose Moments have been opened from their picture this session.
 *
 * The picture is two things at once — the photograph, and a door to the Moments
 * behind it — and a plain tap cannot mean both forever. The first tap opens the
 * Moments, because that is what a ring around a face promises. Once you have
 * been in and come back out, the promise is kept, so the next tap asks which one
 * you meant instead of guessing. Kept at module level so walking to another
 * Space and back does not forget.
 */
const momentsOpened = new Set<number>();

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ marginTop: space.xl }}>
      <Txt variant="label" color="gold" style={{ marginBottom: space.sm }} accessibilityRole="header">
        {title}
      </Txt>
      {children}
    </View>
  );
}

function Fact({ icon, label, value }: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string }) {
  const { colors } = useTheme();
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border }}>
      <Ionicons name={icon} size={18} color={colors.textSecondary} />
      <Txt variant="small" color="textSecondary" style={{ width: 96 }}>
        {label}
      </Txt>
      <Txt variant="bodyStrong" style={{ flex: 1 }}>
        {value}
      </Txt>
    </View>
  );
}

/**
 * The Space.
 *
 * One page and one layout, for two readers: the owner looking at themselves,
 * and somebody looking at them. The brief asked for the *same component*, and
 * this is that: every difference between the two is a boolean, and the
 * owner-only controls — Edit, the gear, the setup rows, Picked — are simply not
 * rendered for a visitor. Nothing about the shape of the page changes, which is
 * the point: you should be able to see your Space the way everybody else does,
 * with your controls sitting on top of it rather than in a second design.
 *
 * It also means an edit shows up immediately: both readers draw from the same
 * queries, and `useMe` is the one the editor invalidates on save.
 */
export function SpaceScreen({
  memberId,
  mine = false,
  onBack,
}: {
  memberId?: number;
  mine?: boolean;
  onBack?: () => void;
}) {
  const id = memberId ?? 0;
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { width, contentWidth, gutter } = useLayout();
  const toast = useToast();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();

  // One query per reader, never both. `enabled` rather than a conditional hook,
  // so the ordering of hooks is the same on both paths.
  const meQ = useMe();
  const otherQ = useUser(id, !mine);
  const query = mine ? meQ : otherQ;

  const moments = useMoments();
  /* Whether this Space's live Moments have been watched, read from the same
     response every ring on every screen is drawn from — not from a second
     question the backend would have to answer differently. */
  const momentSeen = (() => {
    if (mine) return true;
    const group = moments.data?.others?.find((g) => g.user.id === id);
    return group ? !group.hasUnseen : false;
  })();
  const open = useOpenConversation();
  const { openActions } = useMemberActions();
  const [index, setIndex] = useState(0);
  /** The full-screen picture, and the chooser that decides which door opens. */
  const [photoOpen, setPhotoOpen] = useState(false);
  const [faceMenu, setFaceMenu] = useState(false);
  const [spaceMenu, setSpaceMenu] = useState(false);
  const [relationshipList, setRelationshipList] = useState<'addUps' | 'addedUp' | 'keptClose' | null>(null);
  const [listOpenSequence, setListOpenSequence] = useState(0);
  const [visibilityMenu, setVisibilityMenu] = useState(false);
  const [outgoingMenu, setOutgoingMenu] = useState(false);
  const [homieRequestsOpen, setHomieRequestsOpen] = useState(false);
  const qc = useQueryClient();
  const [showFullBio, setShowFullBio] = useState(false);

  /**
   * Opening somebody's Space is the one thing the feed's ring could never learn
   * any other way: there was no record of it anywhere. It is written once per
   * visit, silently, and only ever read back by this member's own ring — the
   * person whose Space it is has no way to see it.
   *
   * Refreshing the ring afterwards is what makes the row feel alive: open a
   * stranger's Space, come back, and if they have a Moment live their face is
   * there, because you have now come across them.
   */
  useEffect(() => {
    if (mine || !id) return;
    let live = true;
    void recordSpaceView(id)
      .then((ok) => {
        if (live && ok) void qc.invalidateQueries({ queryKey: keys.momentCircles });
      })
      .catch(() => {});
    return () => { live = false; };
  }, [mine, id, qc]);

  /**
   * Whether the page has scrolled past the cover.
   *
   * The header sits over the photograph while the photograph is there, and
   * becomes a bar of the page's own colour once it is not — which is the only
   * way a control can be over a picture and over white text at the same time
   * without drawing a box around itself in the case where it does not need one.
   */
  const [scrolled, setScrolled] = useState(false);

  /**
   * A Space is four things, in this order, and nothing else:
   *
   *   Crushes — what they have posted. A post *is* a Crush on this product, so
   *              the tab is named for the thing, not for the container.
   *   Moments  — what they have shared today.
   *   Circles  — where they belong.
   *   About    — who they are: the words, what they are looking for, their
   *              interests, and the facts they filled in.
   *
   * About used to be loose prose under the post list, which made the page a
   * scroll with no end and no boundary: you reached the bottom of somebody's
   * posts and then kept walking through their biography. Everything that is
   * *about* the person is a tab now, and the page ends where the tab ends.
   */
  const [tab, setTab] = useState<'crushes' | 'moments' | 'circles' | 'about'>('crushes');

  // Their Circles, or yours. Same page, same component.
  const mineCircles = useMyCircles(mine);
  const theirCircles = useMemberCircles(mine ? null : id || null);
  // The same RPC in both modes: `space_posts` already answers for your own id,
  // so an owner's Flows and a visitor's are the same list from the same call.
  const spaceId = mine ? (meQ.data?.id ?? 0) : id;
  const posts = useSpacePosts(spaceId, spaceId > 0);
  const relationship = useQuery({
    queryKey: ['space-relationship-stats', meQ.data?.id, spaceId],
    queryFn: () => spaceRelationshipStats(spaceId), enabled: !!meQ.data?.id && spaceId > 0,
    staleTime: 0, refetchInterval: 30_000,
  });
  const homies = useQuery({
    queryKey: ['holup-homie-stats', meQ.data?.id, spaceId], queryFn: () => homieStats(spaceId),
    enabled: !!meQ.data?.id && spaceId > 0, staleTime: 0, refetchInterval: 30_000,
  });
  /* How many people opened this Space. Only ever asked for your own: the
     database would refuse the question about somebody else, so the app does not
     ask it. The number is a door to the full list, not a statistic to admire. */
  const visibilityMutation = useMutation({ mutationFn: setAddUpListVisibility,
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['space-relationship-stats'] }); toast({kind: 'success', title: 'Privacy updated'}); },
    onError: (e) => toast({kind:'error', title:'Couldn’t update privacy', message:(e as Error).message}),
  });

  const followSettingsMutation = useMutation({ mutationFn: ({approval, visibility}: {approval: boolean | null; visibility: AddUpListVisibility | null}) => setFollowSettings(approval, visibility),
    onSuccess: () => { void qc.invalidateQueries({queryKey: ['space-relationship-stats']}); toast({kind:'success', title:'Privacy updated'}); },
    onError: (e) => toast({kind:'error', title:'Couldn’t update privacy', message:(e as Error).message}),
  });

  const p: FullProfile | null = mine
    ? meQ.data
      ? asFullProfile(meQ.data, moments.data?.mine.moments ?? [])
      : null
    : otherQ.data ?? null;
  const bannerQ = useSpaceBanner(meQ.data?.id, p?.id);
  const bannerUrl = bannerQ.data ?? null;
  const bannerPending = !bannerQ.isError && (meQ.isLoading || bannerQ.isLoading);

  const { height: windowH } = useWindowDimensions();
  const heroW = Math.min(width, contentWidth);
  // A cover, not a portrait: wide enough to read as the backdrop of the Space,
  // short enough that the face, the name and the tabs are all on the first
  // screen without scrolling.
  /* The cover is a band across the top, not a page of its own.
     At 0.98 the cover alone was most of the screen, so the name, the Add up and
     the tabs were pushed below the fold and the Space opened on a photograph and
     nothing else. A photograph that fills its own height also leaves the
     letterboxed bands a whole frame is supposed to avoid, which read as the
     picture having been cropped and the rest of the space abandoned. 0.62 is a
     cover: the picture is still the first thing you see, and the person, the
     Add up and the four tabs are on the same screen with it. */
  const hasBanner = !!bannerUrl;
  // Banner and plain cover share the same horizontal band: the avatar never moves.
  const heroH = insets.top + 105;

  /**
   * What tapping somebody's face means.
   *
   * No Moments, nothing to open behind the picture: tapping it shows the
   * picture, full screen, which is the only thing it could sensibly do. With
   * Moments, the first tap in a session opens them — that is the door the ring
   * draws. Every tap after that asks, because by then the person has seen both
   * and only they know which one they came back for.
   */
  const onFacePress = () => {
    const who = p?.id;
    if (!p || who == null) return;
    if (!p.moments.length) {
      setPhotoOpen(true);
      return;
    }
    if (!momentsOpened.has(who)) {
      momentsOpened.add(who);
      navigation.navigate('MomentViewer', { userId: who, mine });
      return;
    }
    setFaceMenu(true);
  };
  const goBack = onBack ?? (navigation.canGoBack() ? () => navigation.goBack() : undefined);

  if (query.isLoading && !p) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <Skeleton style={{ width: '100%', height: heroH, borderRadius: 0 }} />
        <View style={{ padding: gutter, gap: 12 }}>
          <Skeleton style={{ height: 18, width: '60%' }} />
          <Skeleton style={{ height: 14, width: '90%' }} />
          <Skeleton style={{ height: 14, width: '75%' }} />
        </View>
      </View>
    );
  }
  if (query.isError || !p) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top, paddingHorizontal: gutter }}>
        {goBack ? <IconButton icon="chevron-back" label="Go back" onPress={goBack} style={{ marginTop: space.sm }} /> : null}
        <ErrorState error={query.error} message="This Space isn’t available." onRetry={query.refetch} />
      </View>
    );
  }

  const member = { id: p.id, name: p.name, age: p.age, connected: p.crush.mutual, context: 'profile', onGone: () => (goBack ? goBack() : undefined) };


  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const i = Math.round(e.nativeEvent.contentOffset.x / heroW);
    if (i !== index) setIndex(i);
  };

  const message = async () => {
    if (!p.canMessage) {
      toast({ kind: 'info', title: 'Not yet', message: p.messageBlockReason || 'Add up with them first.' });
      return;
    }
    try {
      const conv = await open.mutateAsync(p.id);
      navigation.navigate('Chat', { conversationId: conv.id });
    } catch (e) {
      toast({ kind: 'error', title: 'Couldn’t open chat', message: (e as Error).message });
    }
  };

  const lifestyle = lifestyleFacts(p);

  /* Two links, because they answer two different questions.
     `holupp.net/u/<handle>` is the public one: it opens a real page with the
     member's name, bio and seal, and it is the link to post in a group chat.
     The token link is the narrower one — it works even when the Space is not
     open to everyone, and revoking it kills every copy in circulation. */
  const sharePublic = () => { void shareProfileLink(p.username || '').then((result) => { if (result === 'copied') toast({ kind: 'success', title: 'Link copied' }); }).catch(() => toast({ kind: 'error', title: 'Couldn’t share link', message: 'This Space needs a handle first.' })); };
  const copyPublic = () => { void copyProfileLink(p.username || '').then(() => toast({ kind: 'success', title: 'Link copied' })).catch(() => toast({ kind: 'error', title: 'Couldn’t copy link', message: 'This Space needs a handle first.' })); };

  const spaceActions = [
    { label: 'Share Space', icon: <Ionicons name="share-outline" size={20} color={colors.textSecondary} />, immediateOnWeb: true, onPress: sharePublic },
    { label: 'Copy Space link', icon: <Ionicons name="copy-outline" size={20} color={colors.textSecondary} />, hint: p.username ? `holupp.net/u/${p.username}` : 'Space privacy still applies', immediateOnWeb: true, onPress: copyPublic },
    ...(p.username ? [{
      label: 'Send a private link',
      icon: <Ionicons name="lock-closed-outline" size={20} color={colors.textSecondary} />,
      hint: 'Works even if this Space is not open to everyone',
      immediateOnWeb: true,
      onPress: () => { void copySpaceLink(p.id).then(() => toast({ kind: 'success', title: 'Private link copied' })).catch(() => toast({ kind: 'error', title: 'Couldn’t copy link' })); },
    }] : []),
    ...(p.username ? [{
      label: 'Share private link',
      icon: <Ionicons name="paper-plane-outline" size={20} color={colors.textSecondary} />,
      immediateOnWeb: true,
      onPress: () => { void shareSpaceLink(p.id).then((result) => { if (result === 'copied') toast({ kind: 'success', title: 'Private link copied' }); }).catch(() => toast({ kind: 'error', title: 'Couldn’t share link' })); },
    }] : []),
  ];

  return (
    <View style={{ flex: 1 }}>
      {/* ── The wash ─────────────────────────────────────────────────────────
          HolUpp's Space is one soft field of colour rather than a white page
          with coloured pieces on it: coral at the top, drifting through pink
          into lavender by the time you reach the tabs, then settling under the
          content. It sits behind everything and takes no touches, so the page
          reads as one surface instead of a header bolted onto a list.

          In light mode the wash is the brand's own gradient at low opacity over
          cream; in dark mode the same stops sit over near-black, where they read
          as light rather than paint. Both are the palette's colours — nothing
          here is a new colour invented for this screen. */}
      <LinearGradient
        pointerEvents="none"
        colors={
          colors.scheme === 'dark'
            ? ['rgba(255,135,136,0.34)', 'rgba(237,89,175,0.30)', 'rgba(183,110,234,0.20)', 'rgba(120,70,180,0.06)', 'rgba(0,0,0,0)']
            : ['rgba(255,170,150,0.62)', 'rgba(255,159,197,0.48)', 'rgba(214,168,240,0.34)', 'rgba(228,205,248,0.16)', 'rgba(255,248,248,0)']
        }
        locations={[0, 0.26, 0.52, 0.78, 1]}
        style={{ position: 'absolute', left: 0, right: 0, top: 0, height: Math.max(heroH + 620, 900) }}
      />
      <ScrollView
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, space.md) + space.lg }}
        showsVerticalScrollIndicator={false}
        onScroll={(e) => {
          const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
          const next = contentOffset.y > heroH - (insets.top + 64);
          if (next !== scrolled) setScrolled(next);
          /* A Space holds more than one page. When the reader gets within a
             screen of the end, the next page is asked for — the list below is
             long enough that nothing else would ever ask. */
          if (tab === 'crushes' && contentOffset.y + layoutMeasurement.height >= contentSize.height - 600) {
            posts.loadOlder();
          }
        }}
        scrollEventThrottle={16}
      >
        {/* No banner means no cover, and no cover means the wash shows through.
            This box used to be filled with the page colour either way, which
            drew a hard line across the gradient exactly where the cover would
            have ended — a photograph's edge with no photograph in it. */}
        <View style={{ width: heroW, height: heroH, alignSelf: 'center', position: 'relative', overflow: 'hidden', backgroundColor: hasBanner ? '#0A0710' : 'transparent' }}>
          {bannerPending ? (
            <Skeleton style={{ width: heroW, height: heroH, borderRadius: 0 }} />
          ) : bannerUrl ? (
            <>
              <Image source={mediaSource(mediaUrl(bannerUrl))} style={{ width: heroW, height: heroH }} contentFit="cover" cachePolicy="none" accessibilityLabel={`${p.name}’s Space banner`} />
              <LinearGradient pointerEvents="none" colors={[`${colors.bg}00`, `${colors.bg}18`, `${colors.bg}85`, colors.bg]} locations={[0, 0.32, 0.72, 1]} style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: Math.min(heroH * 0.48, 150) }} />
            </>
          ) : null}
        </View>

        {/*
          The face, overlapping the cover the way a profile picture is meant to.
          It carries the Moments ring when there is something to watch, so the
          ring is still the way in — it just is not a second avatar floating in
          the middle of a name line.

          Three states, the same three the Moments row uses: a coloured ring for
          something you have not watched, a quiet ring for something you have,
          and no ring at all when there is nothing live. A viewed Moment keeps
          its ring because the door is still there; it just stops shouting.
        */}
        <View style={{ width: '100%', maxWidth: contentWidth, alignSelf: 'center', paddingHorizontal: gutter }}>
          {/* The face stands on the edge of the cover by half, alone on its own
              line. The name used to sit beside it, so on a narrow phone a long
              name and two chips had to fit in whatever width the face left —
              the row leaned on the photograph and on the face. Everything under
              the face is a column now: no line is asked to share space it does
              not have. */}
          {/* ── The header block ─────────────────────────────────────────────
              Photo on the left, and everything that identifies the person on the
              right of it: name, handle, and the numbers. This is the arrangement
              every modern social profile converged on, for one reason — the name
              is the biggest thing on the page and the numbers are read in the
              same glance, without a row of boxes between them.

              We had the face alone on its own line and the numbers in a wrapping
              row underneath, which cost about 120 points of vertical space and
              pushed the tabs — the thing people actually came to use — below the
              fold. */}
          <View style={{ marginTop: -(FACE / 2 + 4), flexDirection: 'row', alignItems: 'flex-start', gap: space.md }}>
            <Pressable
              onPress={onFacePress}
              accessibilityRole="button"
              accessibilityLabel={p.moments.length ? `Open ${p.name}’s photo or Moments` : `See ${p.name}’s photo`}
            >
              {/* The ring is a door to Moments: coloured when there is something
                  unwatched, quiet once watched, absent when there is nothing.
                  On your own Space there is no ring — the Moments tab below is
                  already that door, and a ring on your own face reads as a shape
                  stuck behind the picture. */}
              {!mine && p.moments.length ? (
                <LinearGradient
                  colors={momentSeen ? [MOMENT_RING_SEEN, MOMENT_RING_SEEN] : [colors.gold, colors.crush, colors.goldDeep]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={{ width: FACE + 9, height: FACE + 9, borderRadius: (FACE + 9) / 2, alignItems: 'center', justifyContent: 'center' }}
                >
                  <View style={{ padding: 2.5, borderRadius: FACE, backgroundColor: colors.bg }}>
                    <Avatar uri={p.photos[0]?.url ?? null} name={p.name} size={FACE} />
                  </View>
                </LinearGradient>
              ) : (
                /* The two-and-a-half point gap between the ring and the picture
                   is the page's own colour, so it has to be a colour: left
                   transparent it shows whatever is behind it, which on the wash
                   is a second, muddier ring. */
                <View style={{ padding: 2.5, borderRadius: FACE, backgroundColor: colors.bg }}>
                  <Avatar uri={p.photos[0]?.url ?? null} name={p.name} size={FACE} />
                </View>
              )}
            </Pressable>

            <View style={{ flex: 1, minWidth: 0, paddingTop: space.md }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Txt variant="title" numberOfLines={1} style={{ flexShrink: 1 }}>
                  {p.name}
                  {p.age ? <Txt variant="title" color="textSecondary">{`, ${p.age}`}</Txt> : null}
                </Txt>
                <VerifiedBadge size={18} tier={p.badgeTier ?? (p.verified ? 'verified' : 'none')} />
              </View>

              <Txt variant="small" color="textSecondary" numberOfLines={1} style={{ marginTop: 2 }}>
                {[p.username ? `@${p.username}` : null, p.pronouns].filter(Boolean).join('  ·  ')}
              </Txt>

              {/* The X-style meta line: where they are, and the door to their
                  Space. Only what is true is shown — no invented join date. */}
              {(p.city || p.username) ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12, marginTop: 6 }}>
                  {p.city ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                      <Ionicons name="location-outline" size={13} color={colors.textMuted} />
                      <Txt variant="caption" color="textSecondary">{p.city}</Txt>
                    </View>
                  ) : null}
                  {p.username ? (
                    <Pressable onPress={copyPublic} accessibilityRole="link" accessibilityLabel="Copy your Space link" style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                      <Ionicons name="link-outline" size={13} color={colors.primary} />
                      <Txt variant="caption" color="primary">holupp.net/u/{p.username}</Txt>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}

              {/* The numbers, as prose. On your own Space, four of them, evenly
                  spaced, each one its own door: Add Ups, Added Up, Homies and
                  the likes their content has earned. On somebody else's Space
                  the Homies number is not a second door to the same list the
                  Homies pill below already opens — a visitor sees three numbers,
                  Add Ups, Added Up and Likes, and reaches the Homies list from
                  the pill that says Homies.

                  They are evenly spaced rather than tucked together because
                  four numbers with four words under them is already a row; the
                  row is where the eye lands after the name, so it should look
                  deliberate rather than crowded into one corner. */}
              {relationship.data ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 16, rowGap: 6, marginTop: space.sm }}>
                  <Pressable
                    style={{ flexDirection: 'row', alignItems: 'baseline', gap: 5 }}
                    onPress={() => { setListOpenSequence(n => n + 1); setRelationshipList('addUps'); }}
                    accessibilityRole="button"
                    accessibilityLabel={`${relationship.data.addUps} Add Ups. View people`}
                  >
                    <Txt variant="bodyStrong" style={{ fontSize: 17 }}>{formatCount(relationship.data.addUps)}</Txt>
                    <Txt variant="caption" color="textSecondary" numberOfLines={1} style={{ fontSize: 12.5 }}>Add Ups</Txt>
                  </Pressable>
                  {typeof relationship.data.addedUp === 'number' ? (
                    <Pressable
                      style={{ flexDirection: 'row', alignItems: 'baseline', gap: 5 }}
                      onPress={() => { setListOpenSequence(n => n + 1); setRelationshipList('addedUp'); }}
                      accessibilityRole="button"
                      accessibilityLabel={`${relationship.data.addedUp} Added Up. View people`}
                    >
                      <Txt variant="bodyStrong" style={{ fontSize: 17 }}>{formatCount(relationship.data.addedUp)}</Txt>
                      <Txt variant="caption" color="textSecondary" numberOfLines={1} style={{ fontSize: 12.5 }}>Added Up</Txt>
                    </Pressable>
                  ) : null}
                  {mine && homies.data ? (
                    <Pressable
                      style={{ flexDirection: 'row', alignItems: 'baseline', gap: 5 }}
                      onPress={() => { setListOpenSequence(n => n + 1); setRelationshipList('keptClose'); }}
                      accessibilityRole="button"
                      accessibilityLabel={`${homies.data.count} Homies. View people`}
                    >
                      <Txt variant="bodyStrong" style={{ fontSize: 17 }}>{formatCount(homies.data.count)}</Txt>
                      <Txt variant="caption" color="textSecondary" numberOfLines={1} style={{ fontSize: 12.5 }}>Homies</Txt>
                    </Pressable>
                  ) : null}
                  {/* All Round Likes: posts + Moments + comments. On a backend
                      older than the one that counts all three the field is absent
                      and this falls back to post likes, so the space is never
                      empty and never claims a number it cannot back. The two wide
                      words do not fit under a quarter of a phone, so the label
                      stays the house word and the sentence that defines it lives
                      in the About tab and in the accessibility label. */}
                  {typeof (relationship.data.allRoundLikes ?? relationship.data.postLikes) === 'number' ? (
                    <View
                      style={{ flexDirection: 'row', alignItems: 'baseline', gap: 5 }}
                      accessibilityLabel={
                        typeof relationship.data.allRoundLikes === 'number'
                          ? `${relationship.data.allRoundLikes} likes received across posts, Moments and comments`
                          : `${relationship.data.postLikes} post likes`
                      }
                    >
                      <Txt variant="bodyStrong" style={{ fontSize: 17 }}>{formatCount((relationship.data.allRoundLikes ?? relationship.data.postLikes)!)}</Txt>
                      <Txt variant="caption" color="textSecondary" numberOfLines={1} style={{ fontSize: 12.5 }}>
                        {typeof relationship.data.allRoundLikes === 'number' ? 'Likes' : mine ? 'Post likes' : 'Public post likes'}
                      </Txt>
                    </View>
                  ) : null}
                  {/* Who opened the Space, and the way in to the list of them.
                      Owner only: the RPC hands this number to nobody else, so on
                      a visitor's copy of the page it simply is not there. An
                      older backend answers nothing, and the door stays anyway —
                      the list is a separate request that still works. */}
                  {mine ? (
                    typeof relationship.data.views === 'number' ? (
                      <Pressable
                        style={{ flexDirection: 'row', alignItems: 'baseline', gap: 5 }}
                        onPress={() => navigation.navigate('SpaceViewers')}
                        accessibilityRole="button"
                        accessibilityLabel={`${relationship.data.views} people opened your Space. See who`}
                      >
                        <Txt variant="bodyStrong" style={{ fontSize: 17 }}>{formatCount(relationship.data.views)}</Txt>
                        <Txt variant="caption" color="textSecondary" numberOfLines={1} style={{ fontSize: 12.5 }}>Views</Txt>
                      </Pressable>
                    ) : (
                      <Pressable
                        style={{ flexDirection: 'row', alignItems: 'baseline', gap: 5 }}
                        onPress={() => navigation.navigate('SpaceViewers')}
                        accessibilityRole="button"
                        accessibilityLabel="Space views. See who"
                      >
                        <Txt variant="bodyStrong" style={{ fontSize: 17 }}>—</Txt>
                        <Txt variant="caption" color="textSecondary" numberOfLines={1} style={{ fontSize: 12.5 }}>Views</Txt>
                      </Pressable>
                    )
                  ) : null}
                </View>
              ) : relationship.isError ? (
                <Pressable accessibilityRole="button" onPress={() => void relationship.refetch()}>
                  <Txt variant="small" color="textSecondary">Tap to retry</Txt>
                </Pressable>
              ) : null}
            </View>
          </View>

          {/* ── One action row ───────────────────────────────────────────────
              Everything you can do about this person, in one line: the main act
              as a wide pill, the smaller ones as circles beside it. On your own
              Space the main act is Edit Space; on somebody else's it is Add Up,
              which is what a visitor came to press.

              The owner controls that used to live as text links in the stats row
              — Add Up privacy, Added Up privacy, Homie requests — are moved into
              that same row as the two circles and the menu, so they are reachable
              without a line of gold text sitting in the middle of the numbers. */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.md }}>
            {mine ? (
              <Pressable
                onPress={() => navigation.navigate('EditProfile')}
                accessibilityRole="button"
                accessibilityLabel="Edit your Space"
                style={{ flex: 1, backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.border, borderRadius: 999, paddingVertical: 12, alignItems: 'center' }}
              >
                <Txt variant="button" style={{ color: colors.text }}>Edit Space</Txt>
              </Pressable>
            ) : (
              <View style={{ flex: 1 }}>
                <FollowButton id={p.id} name={p.name} full />
              </View>
            )}

            {mine ? (
              <>
                {/* Two lists, two locks, and they are told apart by name. The
                    lock opens the Added Up list — who may see the people *you*
                    added — because the arrow next to it holds the Add Ups
                    themselves. Naming it "Add Up list privacy" and opening the
                    other sheet was one lock standing in front of the wrong door. */}
                <IconButton icon="lock-closed-outline" size={44} variant="surface" label="Added Up list privacy" onPress={() => setOutgoingMenu(true)} />
                <IconButton icon="person-add-outline" size={44} variant="surface" label="View Homie requests" onPress={() => setHomieRequestsOpen(true)} />
              </>
            ) : (
              <>
                <IconButton icon="chatbubble-outline" size={44} variant="surface" color={p.canMessage ? colors.text : colors.textMuted} label={`Whisper ${p.name}`} onPress={message} />
                <IconButton icon="ellipsis-horizontal" size={44} variant="surface" label={`More options for ${p.name}`} onPress={() => openActions(member, spaceActions)} />
              </>
            )}
          </View>

          {/* The bio, under the action row: read after you know who this is
              and what you can do about it, which is the order the brief asks
              for (name, proof, action, context). */}
          {p.bio ? (
            <View style={{ marginTop: space.md }}>
              <Txt variant="body" numberOfLines={showFullBio ? undefined : 3}><LinkText text={p.bio} bare /></Txt>
              {p.bio.length > 80 ? (
                <Pressable onPress={() => setShowFullBio((open) => !open)} accessibilityRole="button" accessibilityLabel={showFullBio ? 'Show less bio' : 'Show full bio'}>
                  <Txt variant="small" color="gold">{showFullBio ? 'Show less' : 'Show more'}</Txt>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {/* Keep Close is a thing one member does to another, so it belongs
              with the other actions on somebody else's Space and nowhere on
              your own. */}
          {mine ? null : (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: space.sm, flexWrap: 'wrap' }}>
              <HomieButton id={p.id} name={p.name} />
            </View>
          )}

          {/* The state pills used to sit on the bottom of the cover, which put
              them directly behind the face — a rounded rectangle poking out at
              the corners of a circle, unreadable and untappable. They are on
              the page now, where they can be read and pressed. */}
          {(mine && meQ.data?.status === 'paused') || p.online || p.activity || p.crush.mutual || p.crush.received ? (
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap', marginTop: space.sm }}>
              {p.online ? (
                <Pill tone="neutral" label="Online now" icon={<OnlineDot size={8} style={{ borderWidth: 0 }} />} />
              ) : p.activity ? (
                <Pill tone="neutral" label={p.activity} />
              ) : null}
              {p.crush.mutual ? (
                <Pill tone="crush" label="Both added up" icon={<Ionicons name="heart" size={11} color={colors.crush} />} />
              ) : p.crush.received ? (
                <Pill
                  tone="crush"
                  label={p.crush.receivedDeep ? 'Big Up from them' : 'Added up with you'}
                  icon={<Ionicons name="heart" size={11} color={colors.crush} />}
                />
              ) : null}
              {mine && meQ.data?.status === 'paused' ? <Pill tone="neutral" label="Hidden from Discover" /> : null}
            </View>
          ) : null}
        </View>

        {/* HolUpp Identity sits between the name block and the Big Up note, in
            the page's own flow: a label and one line, no card, no colour of its
            own. It renders nothing at all when there is nothing to say — a
            visitor sees no gap and no placeholder.

            `mine` is the only switch that matters here. Your own Space always
            shows your identity, including while it is still developing and
            including after you hide it from other people: hiding is a statement
            to strangers, not a way to hide from yourself. */}
        <IdentitySection memberId={p.id} mine={mine} />

        <View style={{ width: '100%', maxWidth: contentWidth, alignSelf: 'center', paddingHorizontal: gutter }}>
          {!mine && p.crush.note ? (
            <View style={{ marginTop: space.lg, backgroundColor: colors.goldSoft, borderRadius: radius.lg, padding: space.md, borderWidth: 1, borderColor: colors.goldLine }}>
              <Txt variant="label" color="gold">
                Big Up note
              </Txt>
              <Txt variant="accent" style={{ marginTop: 6 }}>
                “{p.crush.note}”
              </Txt>
            </View>
          ) : null}

          {/* The tabs come straight after the name, on everybody's Space.
              This is the whole complaint that started the correction: on your own
              page the row sat under About, Looking for and Interests, so the
              first thing below your face was prose and the tabs were somewhere
              past it. Same order as the visitor view now — cover, face, name,
              tabs — and the hand can turn the page either way. */}
          <View style={{ marginTop: space.md }}>
            {/* The words, then the page under them. These are one control, not
                two: `Tabs` is where the labels are and what you press, and
                `SwipeTabs` is the same choice made with the hand. Neither works
                without the other — a swipe with no visible tabs is a page with
                no name, and tabs that do not swipe are a menu pretending to be a
                page. */}
            <Tabs
              tabs={[
                { id: 'crushes' as const, label: 'Crushes' },
                { id: 'moments' as const, label: 'Moments' },
                { id: 'circles' as const, label: 'Circles' },
                { id: 'about' as const, label: 'About' },
              ]}
              active={tab}
              onChange={setTab}
              variant="accent"
              accessibilityLabel={`${p.name}’s Space`}
            />
            <View style={{ height: 1, backgroundColor: colors.border, marginTop: space.xs }} />
            <View style={{ marginTop: space.md }}>
            <SwipeTabs
              options={['crushes', 'moments', 'circles', 'about'] as const}
              value={tab}
              onChange={setTab}
              width={contentWidth - gutter * 2}
            >
            {tab === 'crushes' ? (
              <SpacePosts
                items={posts.posts}
                loading={posts.isLoading}
                loadingMore={posts.isFetchingNextPage}
                failed={posts.isError}
                name={p.name}
                onRetry={() => void posts.refresh()}
                /*
                 * The same door rule as everywhere else: words go to the page
                 * built for words, anything with a picture goes to the pager.
                 * Every tile used to open the pager, so a written post on your
                 * own Space dropped you into the Flow with nothing to show.
                 */
                onOpen={(post) =>
                  navigation.navigate(post.mediaUrl ? 'PostViewer' : 'TextPost', { postId: post.id })
                }
              />
            ) : null}
            {tab === 'moments' ? (
              <SpaceMoments
                moments={p.moments}
                name={p.name}
                onOpen={(momentId) => navigation.navigate('MomentViewer', { userId: p.id, mine, momentId })}
              />
            ) : null}
            {tab === 'circles' ? (
              <View style={{ gap: space.sm }}>
                {/* The room you start, and the rooms you are in, live on one
                    page — and until now that page had no door on the Space it
                    belongs to. Two actions, one page. */}
                {mine ? (
                  <View style={{ flexDirection: 'row', gap: space.sm }}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Button
                        title="Start a Circle"
                        variant="secondary"
                        size="sm"
                        icon="add"
                        onPress={() => navigation.navigate('Circles', { create: true })}
                      />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Button
                        title="All your Circles"
                        variant="ghost"
                        size="sm"
                        onPress={() => navigation.navigate('Circles')}
                      />
                    </View>
                  </View>
                ) : null}
                  <SpaceCircles
                  items={(mine ? mineCircles.data?.items : theirCircles.data?.items) ?? []}
                  loading={mine ? mineCircles.isLoading : theirCircles.isLoading}
                  onOpen={(circleId) => navigation.navigate('Circle', { circleId })}
                  onPreview={(circleId) => navigation.navigate('CirclePreview', { circleId })}
                />
              </View>
            ) : null}
            {tab === 'about' ? (
              <SpaceAbout
                profile={p}
                lifestyle={lifestyle}
                mine={mine}
                /* The header has room for four numbers and no room to say what
                   the fourth one means. The About tab is where the page is
                   allowed to explain itself, so the sentence lives there. */
                likesLine={
                  typeof relationship.data?.allRoundLikes === 'number'
                    ? `${formatCount(relationship.data.allRoundLikes)} likes on everything ${mine ? 'you have' : `${p.name} has`} posted — posts, Moments and comments.`
                    : undefined
                }
                onReport={mine ? undefined : () => openActions(member)}
              />
            ) : null}
            </SwipeTabs>
            </View>
          </View>

          {/* Nothing below this line. The page is the four tabs and stops: the
              words, the interests and the facts are the About tab now, and the
              visitor's report link moved in there with them. */}
        </View>
      </ScrollView>
      {!mine ? <SpaceNavigation /> : null}

      {/* --------------------------------------------- the face, full screen
          The picture on its own, nothing over it: the same photograph the cover
          shows, at the size it was taken, one tap to put away. */}
      <Modal visible={photoOpen} animationType="fade" onRequestClose={() => setPhotoOpen(false)} statusBarTranslucent>
        <View style={{ flex: 1, backgroundColor: '#000' }}>
          <ScrollView
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            contentOffset={{ x: index * width, y: 0 }}
            onScroll={onScroll}
            scrollEventThrottle={32}
          >
            {(p.photos.length ? p.photos : [{ id: 0, url: '' }]).map((ph, i) => (
              <Pressable key={ph.id} onPress={() => setPhotoOpen(false)} accessibilityRole="button" accessibilityLabel="Close the picture" style={{ width, height: windowH, alignItems: 'center', justifyContent: 'center' }}>
                <Photo uri={ph.url || null} fit="contain" style={{ width, height: windowH }} alt={`${p.name}, photo ${i + 1} of ${p.photos.length}`} priority="high" />
              </Pressable>
            ))}
          </ScrollView>
          <View style={{ position: 'absolute', top: insets.top + space.sm, right: gutter }}>
            <IconButton icon="close" label="Close the picture" variant="glass" onPress={() => setPhotoOpen(false)} />
          </View>
          {p.photos.length > 1 ? (
            <View style={{ position: 'absolute', bottom: insets.bottom + space.lg, left: 0, right: 0, flexDirection: 'row', gap: 4, justifyContent: 'center' }}>
              {p.photos.map((ph, i) => (
                <View key={ph.id} style={{ width: 22, height: 3, borderRadius: 2, backgroundColor: i === index ? '#fff' : 'rgba(255,255,255,0.35)' }} />
              ))}
            </View>
          ) : null}
        </View>
      </Modal>

      {/* ---------------------------------------------- the two doors, chosen
          A face with Moments behind it is two doors. The first tap opens the
          Moments, because that is what the ring promises. From then on the tap
          asks, and this is where it asks. */}
      <BottomSheet visible={faceMenu} onClose={() => setFaceMenu(false)} title={p.name} subtitle="What would you like to see?">
        <Pressable
          onPress={() => { setFaceMenu(false); setPhotoOpen(true); }}
          accessibilityRole="button"
          style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md }}
        >
          <Ionicons name="image-outline" size={22} color={colors.text} />
          <View style={{ flex: 1 }}>
            <Txt variant="bodyStrong">View profile picture</Txt>
            <Txt variant="caption" color="textSecondary">{p.photos.length > 1 ? `${p.photos.length} photos` : 'The picture on the cover'}</Txt>
          </View>
        </Pressable>
        <View style={{ height: 1, backgroundColor: colors.border }} />
        <Pressable
          onPress={() => { setFaceMenu(false); momentsOpened.add(p.id); navigation.navigate('MomentViewer', { userId: p.id, mine }); }}
          accessibilityRole="button"
          style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md }}
        >
          <Ionicons name="play-circle-outline" size={22} color={colors.text} />
          <View style={{ flex: 1 }}>
            <Txt variant="bodyStrong">{mine ? 'View your Moments' : `View ${p.name}’s Moments`}</Txt>
            <Txt variant="caption" color="textSecondary">{p.moments.length === 1 ? '1 Moment live' : `${p.moments.length} Moments live`}</Txt>
          </View>
        </Pressable>
        <Button title="Cancel" variant="ghost" onPress={() => setFaceMenu(false)} style={{ marginTop: space.sm }} />
      </BottomSheet>

      {/* ------------------------------------------------------- the header
          Settings, Picked and Edit, held at the top of the page.

          They used to be a row at the bottom of the feed ("Your Circles", "Your
          Moments", "Picked", "Settings"), which meant the further you posted,
          the further your own account's controls moved. Circles and Moments are
          the tabs above and always were — the same two destinations drawn twice
          — so those rows are gone. Settings and Picked live here now, over the
          cover while the cover is what is behind them, and on the page's own
          colour once it has scrolled away.

          Pinned rather than inside the ScrollView: a control that scrolls is a
          control you have to find. */}
      <View
        pointerEvents="box-none"
        style={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 30 }}
      >
        <View
          pointerEvents="none"
          style={{
            position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 60,
            backgroundColor: scrolled ? colors.bg : 'transparent',
            borderBottomWidth: scrolled ? 1 : 0,
            borderBottomColor: colors.border,
          }}
        />
        {!scrolled && hasBanner ? (
          <LinearGradient
            colors={['rgba(7,7,8,0.38)', 'transparent']}
            style={{ position: 'absolute', top: 0, left: 0, right: 0, height: insets.top + 96 }}
            pointerEvents="none"
          />
        ) : null}
        <View style={{ paddingTop: insets.top + space.sm, paddingHorizontal: gutter, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {/* The same corner, whoever is reading. A visitor gets the way back;
              the owner gets the gear. Neither ever sees both.

              The icon language, so nobody has to guess twice:
                ⚙️  a gear always opens settings — here, the whole of Settings.
                ✏️  a pencil always edits the thing behind it — here, your Space.
              The gear on Notifications opens notification settings for the same
              reason: a gear means settings, wherever it is drawn. */}
          {mine ? (
            <IconButton icon="settings-outline" variant={scrolled || !hasBanner ? 'surface' : 'glass'} label="Settings" onPress={() => navigation.navigate('Settings')} />
          ) : goBack ? (
            <IconButton icon="chevron-back" variant={scrolled || !hasBanner ? 'surface' : 'glass'} label="Go back" onPress={goBack} />
          ) : null}
          <View style={{ flex: 1 }} />
          {mine ? (
            <IconButton icon="bookmark-outline" variant={scrolled || !hasBanner ? 'surface' : 'glass'} label="Picked" onPress={() => navigation.navigate('SavedPosts')} />
          ) : null}
          {mine ? <IconButton icon="ellipsis-horizontal" variant={scrolled || !hasBanner ? 'surface' : 'glass'} label="More Space options" onPress={() => setSpaceMenu(true)} /> : null}
          {mine ? (
            <IconButton icon="create-outline" variant={scrolled || !hasBanner ? 'surface' : 'glass'} label="Edit Space" onPress={() => navigation.navigate('EditProfile')} />
          ) : (
            <IconButton icon="ellipsis-horizontal" variant={scrolled || !hasBanner ? 'surface' : 'glass'} label={`More options for ${p.name}`} onPress={() => openActions(member, spaceActions)} />
          )}
        </View>
      </View>
      <ActionSheet visible={spaceMenu} onClose={() => setSpaceMenu(false)} title="Your Space" actions={spaceActions} />
      <ActionSheet visible={visibilityMenu} onClose={() => setVisibilityMenu(false)} title="Who can see your Add Ups?" actions={([
        ['everyone', 'Everyone who can view your Space'], ['close', 'Homies'], ['private', 'Only you'],
      ] as [AddUpListVisibility, string][]).map(([value, label]) => ({ label: `${relationship.data?.addUpVisibility === value ? '✓ ' : ''}${label}`, hint: 'Totals stay visible. Individual Spaces still follow their privacy settings.', onPress: () => visibilityMutation.mutate(value) }))} />
      <ActionSheet visible={outgoingMenu} onClose={() => setOutgoingMenu(false)} title="Who can see people you added up?" actions={([['everyone','Everyone who can view your Space'],['close','Homies'],['private','Only you']] as [AddUpListVisibility,string][]).map(([value,label]) => ({ label: `${relationship.data?.outgoingVisibility === value ? '✓ ' : ''}${label}`, onPress: () => followSettingsMutation.mutate({approval: null, visibility:value}) }))} />
      {mine ? <HomieRequests visible={homieRequestsOpen} onClose={() => setHomieRequestsOpen(false)} viewerId={meQ.data?.id ?? 0} /> : null}
      <SpaceRelationshipList targetId={p.id} name={p.name} viewerId={meQ.data?.id ?? 0} kind={relationshipList} canView={relationshipList === 'addUps' ? !!relationship.data?.canViewAddUps : relationshipList === 'addedUp' ? !!relationship.data?.canViewAddedUp : !!homies.data?.canView} openSequence={listOpenSequence} onClose={() => setRelationshipList(null)} onOpen={(personId) => { setRelationshipList(null); setTimeout(() => navigation.navigate('UserProfile', { id: personId }), Platform.OS === 'web' ? 0 : 250); }} onOpenPost={(postId) => { setRelationshipList(null); setTimeout(() => navigation.navigate('PostViewer', { postId }), Platform.OS === 'web' ? 0 : 250); }} />
    </View>
  );
}

function SpaceRelationshipList({ targetId, name, viewerId, kind, canView, openSequence, onClose, onOpen, onOpenPost }: { targetId: number; name: string; viewerId: number; kind: 'addUps' | 'addedUp' | 'keptClose' | null; canView: boolean; openSequence: number; onClose: () => void; onOpen: (id: number) => void; onOpenPost: (id: number) => void }) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const q = useInfiniteQuery({
    queryKey: ['space-relationship-people', viewerId, targetId, kind, openSequence], enabled: !!kind && !!viewerId && canView,
    initialPageParam: 0, queryFn: ({ pageParam }) => spaceRelationshipPeople(targetId, kind!, pageParam),
    getNextPageParam: (last, pages) => last.hasMore ? pages.reduce((n, page) => n + page.items.length, 0) : undefined,
    staleTime: 0, gcTime: 0, refetchInterval: 15_000,
  });
  const suggestions = useQuery({ queryKey: ['space-relationship-discover', viewerId], queryFn: publicFlow, enabled: !!kind && !!viewerId, staleTime: 30_000 });
  const people = q.data?.pages.flatMap((page) => page.items) ?? [];
  const publicPosts = shownPosts(suggestions.data ?? []);
  const authors = Array.from(new Map(publicPosts.filter(post => post.author.id !== viewerId).map(post => [post.author.id, post.author])).values()).slice(0, 6);
  const videos = publicPosts.filter(post => post.mediaKind === 'video' && post.mediaUrl).slice(0, 6);
  return <Modal visible={!!kind} animationType="fade" onRequestClose={onClose}>
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: space.md, paddingVertical: space.sm, borderBottomWidth: 1, borderColor: colors.border }}>
        <IconButton icon="chevron-back" label="Back to Space" onPress={onClose} /><Txt variant="subheading">{kind === 'keptClose' ? 'Homies' : kind === 'addedUp' ? 'Added Up' : 'Add Ups'}</Txt>
      </View>
      <ScrollView contentContainerStyle={{ padding: space.md, paddingBottom: Math.max(insets.bottom, space.xl), gap: space.sm }}>
        {!canView ? <Txt color="textSecondary">{name} {kind === 'addedUp' ? 'turned off access to view the people they added up' : `has limited who can view ${kind === 'keptClose' ? 'their Homies' : 'their Add Ups'}`}.</Txt> : <>
          <Txt variant="small" color="textSecondary">People whose Spaces are private or unavailable to you may not appear.</Txt>
          {q.isLoading && kind ? <LoadingBlock label="Loading people" /> : q.isError ? <ErrorState error={q.error} message="Couldn’t load people." onRetry={() => void q.refetch()} /> : people.length === 0 ? <EmptyState title="No people to show" /> : <View style={{ gap: 8, paddingTop: space.sm }}>
            {people.map((person) => <Pressable key={person.id} onPress={() => onOpen(person.id)} accessibilityRole="button" accessibilityLabel={`Open ${person.name}’s Space`} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 }}><Avatar uri={person.photos[0]?.url ?? null} name={person.name} size={42} /><View><Txt variant="bodyStrong">{person.name}</Txt>{person.username ? <Txt variant="small" color="textSecondary">@{person.username}</Txt> : null}</View></Pressable>)}
            {q.hasNextPage ? <Button title="Show more" variant="ghost" loading={q.isFetchingNextPage} onPress={() => void q.fetchNextPage()} /> : null}
          </View>}
        </>}
        <Txt variant="subheading" style={{marginTop: space.xl}}>Discover</Txt>
        {suggestions.isError ? <Button title="Retry Discover" variant="ghost" onPress={() => void suggestions.refetch()} /> : suggestions.isLoading ? <LoadingBlock label="Loading Discover" /> : authors.length || videos.length ? <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: space.sm}}>
          {Array.from({length: Math.max(authors.length, videos.length)}, (_,i) => [
            authors[i] ? (() => { const person=authors[i]; return <View key={`person-${person.id}`} style={{width: '47%', minHeight: 100, backgroundColor: colors.card, padding: space.md, borderRadius: 14, gap: 8}}><Pressable onPress={() => onOpen(person.id)} accessibilityRole="button" accessibilityLabel={`Discover ${person.name}’s Space`}><Avatar uri={person.photos?.[0]?.url ?? null} name={person.name} size={42} /><Txt variant="bodyStrong" numberOfLines={1}>{person.name}</Txt><Txt variant="small" color="textSecondary">View Space</Txt></Pressable><FollowButton id={person.id} name={person.name} compact /></View>; })() : null,
            videos[i] ? (() => { const post=videos[i]; return <Pressable key={`video-${post.id}`} onPress={() => onOpenPost(post.id)} accessibilityRole="button" accessibilityLabel={`Watch ${post.author.name}’s Flow`} style={{width: '47%', backgroundColor: colors.card, borderRadius: 14, overflow: 'hidden'}}><ClipThumb uri={mediaUrl(post.mediaUrl) ?? ""} style={{width: '100%', height: 130}} /><View style={{padding: space.sm}}><Txt variant="bodyStrong" numberOfLines={1}>{post.author.name}</Txt><Txt variant="small" color="textSecondary">Watch Flow</Txt></View></Pressable>; })() : null,
          ])}

        </View> : <Txt color="textSecondary">Nothing to discover right now.</Txt>}
      </ScrollView>
    </View>
  </Modal>;
}

function HomieRequests({visible,onClose,viewerId}: {visible:boolean;onClose:()=>void;viewerId:number}) {
  const {colors}=useTheme(); const insets=useSafeAreaInsets(); const qc=useQueryClient(); const toast=useToast();
  const q=useInfiniteQuery({queryKey:['holup-homie-requests',viewerId],initialPageParam:0,queryFn:({pageParam})=>homieRequests(pageParam),enabled:visible && !!viewerId,getNextPageParam:(last,pages)=>last.hasMore ? pages.reduce((n,p)=>n+p.items.length,0):undefined,staleTime:0});
  const response=useMutation({mutationFn:({id,accept}:{id:number;accept:boolean})=>respondHomie(id,accept),onSuccess:()=>{for(const key of ['holup-homie-requests','holup-homie-status','holup-homie-stats','space-relationship-people']) void qc.invalidateQueries({queryKey:[key]});},onError:e=>toast({kind:'error',title:'Couldn’t answer request',message:(e as Error).message})});
  const items=q.data?.pages.flatMap(p=>p.items) ?? [];
  return <Modal visible={visible} animationType="fade" onRequestClose={onClose}><View style={{flex:1,backgroundColor:colors.bg,paddingTop:insets.top}}><View style={{flexDirection:'row',alignItems:'center',gap:12,padding:space.md}}><IconButton icon="chevron-back" label="Back to Space" onPress={onClose}/><Txt variant="subheading">Homie requests</Txt></View><ScrollView contentContainerStyle={{padding:space.md,gap:space.md}}>
    {q.isLoading ? <LoadingBlock label="Loading requests"/> : q.isError ? <ErrorState error={q.error} message="Couldn’t load requests." onRetry={()=>void q.refetch()}/> : !items.length ? <Txt color="textSecondary">No requests right now.</Txt> : items.map(p=><View key={p.id} style={{flexDirection:'row',alignItems:'center',gap:8}}><Avatar uri={p.photos[0]?.url ?? null} name={p.name} size={40}/><Txt variant="bodyStrong" style={{flex:1}}>{p.name}</Txt><Button title="Accept" size="sm" disabled={response.isPending} onPress={()=>response.mutate({id:p.id,accept:true})}/><Button title="Decline" variant="ghost" size="sm" disabled={response.isPending} onPress={()=>response.mutate({id:p.id,accept:false})}/></View>)}
    {q.hasNextPage ? <Button title="Show more" loading={q.isFetchingNextPage} onPress={()=>void q.fetchNextPage()}/> : null}</ScrollView></View></Modal>;
}

function SpacePosts({
  items,
  loading,
  loadingMore,
  failed,
  name,
  onRetry,
  onOpen,
}: {
  items: Post[];
  loading: boolean;
  loadingMore?: boolean;
  failed: boolean;
  name: string;
  onRetry: () => void;
  onOpen: (post: Post) => void;
}) {
  const { colors } = useTheme();
  const { contentWidth, gutter } = useLayout();
  const cols = 3;
  const gap = 6;
  const tile = (contentWidth - gutter * 2 - gap * (cols - 1)) / cols;
  // Nothing on a Space this build does not show. A clip in the list would be a
  // card that plays nothing, so it is not in the list.
  const shown = shownPosts(items);
  if (loading) {
    return (
      <View style={{ gap: space.md }}>
        <Skeleton style={{ height: 260, borderRadius: radius.lg }} />
        <Skeleton style={{ height: 180, borderRadius: radius.lg }} />
      </View>
    );
  }
  if (failed) {
    return (
      <EmptyState
        icon="cloud-offline-outline"
        title="Couldn’t load their Crushes"
        message="This is usually the connection, not the post."
        action={{ label: 'Try again', onPress: onRetry }}
      />
    );
  }
  if (!shown.length) {
    return (
      <EmptyState
        icon="crush"
        title="Nothing shared yet"
        message={`${name} hasn’t shared anything yet. What they share lands here.`}
      />
    );
  }
  /**
   * A Space is a shelf, not a feed.
   *
   * Scrolling somebody's page used to feel exactly like scrolling Crushes: full
   * cards, one after another, with the same weight as the timeline. It is not
   * the same thing. A Space is where you choose what to watch, so it is a wall
   * of tall tiles — the clip's own first frame, the words over it, and nothing
   * else — and tapping one opens it full screen. That is also what makes a page
   * of twenty posts readable in one look instead of twenty swipes.
   */
  return (
    <View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>
        {shown.map((post) => (
          <Pressable
            key={post.id}
            onPress={() => onOpen(post)}
            accessibilityRole="button"
            accessibilityLabel={`Open ${name}’s post${post.body ? `: ${post.body}` : ''}`}
            style={({ pressed }) => ({ width: tile, opacity: pressed ? 0.85 : 1 })}
          >
            <View
              style={{
                width: tile,
                height: tile * 1.34,
                borderRadius: radius.sm,
                overflow: 'hidden',
                backgroundColor: colors.card,
                borderWidth: 1,
                borderColor: colors.border,
              }}
            >
              {post.mediaKind === 'video' && post.mediaUrl ? (
                <ClipThumb uri={mediaUrl(post.mediaUrl) ?? ''} style={{ width: '100%', height: '100%' }} />
              ) : post.mediaUrl ? (
                <Photo uri={post.mediaUrl} fit="cover" style={{ width: '100%', height: '100%' }} alt="" />
              ) : (
                <View style={{ flex: 1, padding: 8, justifyContent: 'center' }}>
                  <Txt variant="caption" color="textSecondary" numberOfLines={4}>
                    {post.body}
                  </Txt>
                </View>
              )}

              {post.mediaKind === 'video' && post.mediaUrl ? (
                <View style={{ position: 'absolute', top: 6, right: 6, backgroundColor: 'rgba(7,7,8,0.55)', borderRadius: 999, padding: 4 }}>
                  <Ionicons name="play" size={11} color="#FFFFFF" />
                </View>
              ) : null}

              {post.body && post.mediaUrl ? (
                <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 7, paddingVertical: 6, backgroundColor: 'rgba(7,7,8,0.58)' }}>
                  <Txt variant="caption" color="#FFFFFF" numberOfLines={2}>
                    {post.body}
                  </Txt>
                </View>
              ) : null}
            </View>
          </Pressable>
        ))}
      </View>
      {/* The end of a Space is not the end of the posts. This is the quiet
          promise that the next page is on its way. */}
      {loadingMore ? <Skeleton style={{ height: tile * 1.34, borderRadius: radius.sm, marginTop: gap }} /> : null}
    </View>
  );
}

/**
 * Their Circles.
 *
 * Only what they made findable, plus anything you already share with them — the
 * server decides, and this draws what it is given. A Circle is a room; being
 * able to see that a room exists is not the same as being able to read it, so
 * each card says how many are inside instead of what they have been saying.
 */
function SpaceCircles({
  items,
  loading,
  onOpen,
  onPreview,
}: {
  items: {
    id: number;
    name: string;
    about: string;
    theme?: string | null;
    visibility?: string;
    discoverable?: boolean;
    joinPolicy?: 'request' | 'open' | 'invite';
    memberCount: number;
    joined?: boolean;
    myRole?: string;
  }[];
  loading?: boolean;
  onOpen: (id: number) => void;
  onPreview: (id: number) => void;
}) {
  const { colors } = useTheme();
  if (loading) return <Txt variant="small" color="textMuted" style={{ paddingVertical: space.md }}>Loading Circles…</Txt>;
  if (!items.length) {
    return (
      <Txt variant="small" color="textMuted" style={{ paddingVertical: space.md }}>
        No Circles to show. A Circle appears here when its owner makes it public.
      </Txt>
    );
  }
  return (
    <View style={{ gap: space.sm }}>
      {items.map((c) => (
        <SpaceCircleRow key={c.id} circle={c} onOpen={onOpen} onPreview={onPreview} />
      ))}
    </View>
  );
}

/**
 * One room on somebody's Space.
 *
 * If its owners made it public and you are not in it, this is where you ask.
 * The button is a request, never a join: whether it is allowed is decided in the
 * database, and an approved row in `circle_join_requests` is the only thing that
 * creates the membership.
 */
function SpaceCircleRow({
  circle: c,
  onOpen,
  onPreview,
}: {
  circle: {
    id: number;
    name: string;
    about: string;
    theme?: string | null;
    visibility?: string;
    discoverable?: boolean;
    joinPolicy?: 'request' | 'open' | 'invite';
    memberCount: number;
    joined?: boolean;
    myRole?: string;
  };
  onOpen: (id: number) => void;
  onPreview: (id: number) => void;
}) {
  const { colors } = useTheme();
  const theme = resolveTheme(c.theme);
  const discoverable = c.discoverable ?? c.visibility === 'public';
  const policy = c.joinPolicy ?? 'request';
  // `member_circles` marks you as a visitor when you are not in the room, and
  // `my_circles` only ever returns your own — so "am I in this" is one question
  // with two sources.
  const isMember = c.joined ?? (c.myRole ? c.myRole !== 'visitor' : false);
  const action = joinAction({ state: isMember ? 'member' : 'none', joinPolicy: policy, full: c.memberCount >= 12 });

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        padding: space.sm,
        borderRadius: radius.lg,
        backgroundColor: colors.card,
        borderWidth: 1,
        borderColor: colors.border,
      }}
    >
      <Pressable
        onPress={() => (isMember ? onOpen(c.id) : onPreview(c.id))}
        accessibilityRole="button"
        accessibilityLabel={`${c.name}, ${c.memberCount} members`}
        style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, flex: 1, minWidth: 0 }}
      >
        {theme ? (
          <ThemeTile theme={theme} size={64} />
        ) : (
          <View style={{ width: 64, height: 40, borderRadius: radius.md, backgroundColor: colors.elevated }} />
        )}
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Txt variant="subheading" numberOfLines={1} style={{ flexShrink: 1 }}>
              {c.name}
            </Txt>
            {isMember ? (
              <Txt variant="caption" color="gold">
                Yours
              </Txt>
            ) : null}
          </View>
          <Txt variant="caption" color="textMuted" numberOfLines={1}>
            {[
              theme?.label,
              `${c.memberCount} ${c.memberCount === 1 ? 'member' : 'members'}`,
              discoverable ? policyLabel(policy) : 'Private',
            ]
              .filter(Boolean)
              .join(' · ')}
          </Txt>
        </View>
      </Pressable>
      {/* One door, and it is the room's own page: the button there knows exactly
          where you stand, which a row on somebody's Space cannot. */}
      {isMember ? (
        <Ionicons name="chevron-forward" size={16} color={colors.textMuted} />
      ) : discoverable ? (
        <Button
          title={action.kind === 'pending' ? 'Request sent' : action.label}
          variant={action.pressable ? 'outline' : 'ghost'}
          size="sm"
          full={false}
          disabled={!action.pressable}
          onPress={() => onPreview(c.id)}
        />
      ) : (
        <Ionicons name="lock-closed-outline" size={15} color={colors.textMuted} />
      )}
    </View>
  );
}

/** Their Moments, in the same pebble grid the Moments tab uses. */
function SpaceMoments({ moments, name, onOpen }: { moments: MomentSummary[]; name: string; onOpen: (momentId: number) => void }) {
  const { colors } = useTheme();
  const { contentWidth, gutter } = useLayout();
  const cols = 3;
  const gap = 10;
  const w = (contentWidth - gutter * 2 - gap * (cols - 1)) / cols;
  if (!moments.length) {
    return <EmptyState icon="aperture-outline" title="No Moments right now" message={`${name} hasn’t shared a glimpse today. They disappear after 24 hours.`} />;
  }
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>
      {moments.map((m) => (
        <Pressable
          key={m.id}
          /* The pebble tapped is the Moment that opens. */
          onPress={() => onOpen(m.id)}
          accessibilityRole="button"
          accessibilityLabel={`Play ${name}’s Moment${m.body ? `: ${m.body}` : ''}`}
          style={({ pressed }) => ({ width: w, opacity: pressed ? 0.85 : 1 })}
        >
          <View style={{ width: w, height: w * 1.35, borderRadius: w * 0.3, overflow: 'hidden', borderWidth: 1.5, borderColor: colors.goldLine, padding: 2 }}>
            <View style={{ flex: 1, borderRadius: w * 0.3 - 3, overflow: 'hidden', backgroundColor: colors.card }}>
              <MomentPreview
                moment={m as unknown as Parameters<typeof MomentPreview>[0]['moment']}
                style={{ width: '100%', height: '100%' }}
                caption={m.kind !== 'photo'}
                textSize={Math.max(9, w / 11)}
                lines={3}
                /* The pebble is the tap; a shared post inside it is a Moment
                   here, not a way out to somebody else's post. */
                tappable={false}
              />
            </View>
          </View>
        </Pressable>
      ))}
    </View>
  );
}

/**
 * The About tab: who they are, in their own words and in their own facts.
 *
 * This is what used to sit under the post list as loose prose — which made a
 * Space a page that never ended, where you scrolled past somebody's last post
 * and kept walking through their biography. It is a tab now, so the page stops
 * where the content stops, and a visitor who wants the words asks for them.
 *
 * The report/block link belongs to the visitor and lives at the bottom of this
 * tab rather than under everything: it is the last thing on the page, not a
 * fifth thing to scroll past.
 */
function SpaceAbout({
  profile: p,
  lifestyle,
  mine,
  likesLine,
  onReport,
}: {
  profile: FullProfile;
  lifestyle: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string }[];
  mine: boolean;
  /** One sentence saying what the header's Likes number counts. */
  likesLine?: string;
  onReport?: () => void;
}) {
  const { colors } = useTheme();
  const hasWords = Boolean(p.bio) || p.intentions.length > 0 || Boolean(p.relationshipIntention);
  const empty = !hasWords && p.interests.length === 0 && lifestyle.length === 0;

  if (empty && !onReport) {
    return (
      <EmptyState
        icon="person-outline"
        title="Nothing here yet"
        message={
          mine
            ? 'Add a few words, what you are looking for, and a few interests. This is the page people read before they send you a Crush.'
            : `${p.name} hasn’t filled this in yet.`
        }
      />
    );
  }

  return (
    <View style={{ gap: space.lg }}>
      {p.bio ? <Txt variant="body"><LinkText text={p.bio} bare /></Txt> : null}

      {likesLine ? (
        <Txt variant="small" color="textMuted">{likesLine}</Txt>
      ) : null}

      {hasWords && (p.intentions.length || p.relationshipIntention) ? (
        <Section title="Looking for">
          <Txt variant="heading">{p.intentions.map(intentionLabel).join(' • ')}</Txt>
          {p.relationshipIntention ? (
            <Txt variant="body" color="textSecondary" style={{ marginTop: 4 }}>
              {p.relationshipIntention}
            </Txt>
          ) : null}
        </Section>
      ) : null}

      {p.interests.length ? (
        <Section title="Interests">
          <ChipGroup>
            {p.interests.map((i) => (
              <Chip key={i} label={i} tone={p.sharedInterests.includes(i) ? 'primary' : 'default'} icon={p.sharedInterests.includes(i) ? 'sparkles' : undefined} />
            ))}
          </ChipGroup>
          {p.sharedInterests.length ? (
            <Txt variant="small" color="textMuted" style={{ marginTop: 8 }}>
              You both love {p.sharedInterests.slice(0, 3).join(', ')}.
            </Txt>
          ) : null}
        </Section>
      ) : null}

      {lifestyle.length ? (
        <Section title="About me">
          {lifestyle.map((f) => (
            <Fact key={f.label} {...f} />
          ))}
        </Section>
      ) : null}

      {onReport ? (
        <View style={{ marginTop: space.md, flexDirection: 'row', justifyContent: 'center' }}>
          <Pressable onPress={onReport} accessibilityRole="button" accessibilityLabel={`Report or block ${p.name}`} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, padding: 10 }}>
            <Ionicons name="flag-outline" size={15} color={colors.textMuted} />
            <Txt variant="smallStrong" color="textMuted">
              Report or block {p.name}
            </Txt>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

function lifestyleFacts(p: FullProfile) {
  const l = p.lifestyle || {};
  const out: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string }[] = [];
  if (l.work) out.push({ icon: 'briefcase-outline', label: 'Work', value: l.work });
  if (l.education) out.push({ icon: 'school-outline', label: 'Education', value: l.education });
  if (l.height) out.push({ icon: 'resize-outline', label: 'Height', value: `${l.height} cm` });
  if (p.languages?.length) out.push({ icon: 'language-outline', label: 'Languages', value: p.languages.join(', ') });
  if (l.workout) out.push({ icon: 'barbell-outline', label: 'Workout', value: l.workout });
  if (l.drinking) out.push({ icon: 'wine-outline', label: 'Drinking', value: l.drinking });
  if (l.smoking) out.push({ icon: 'leaf-outline', label: 'Smoking', value: l.smoking });
  if (l.pets) out.push({ icon: 'paw-outline', label: 'Pets', value: l.pets });
  if (l.zodiac) out.push({ icon: 'moon-outline', label: 'Zodiac', value: l.zodiac });
  return out;
}
