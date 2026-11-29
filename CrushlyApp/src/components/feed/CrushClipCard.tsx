import { FollowButton } from '../FollowButton';
import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Txt } from '../Txt';
import { Avatar } from '../Photo';
import { VerifiedBadge } from '../Badges';
import { EditedClip } from '../EditedClip';
import { CommentsSheet } from './CommentsSheet';
import { ReactionButton } from './Reactions';
import { ShareToWhisper } from '../ShareToWhisper';
import { LinkText } from '../LinkText';
import { useReactToPost } from '../../api/hooks';
import { mediaUrl } from '../../api/client';
import { mediaSource } from '../../lib/mediaHost';
import { useTrackPostView } from '../../lib/useTrackPostView';
import { useTheme } from '../../theme/ThemeProvider';
import { elevation, radius, space, stroke } from '../../theme/tokens';
import { formatCount, spokenCount } from '../../lib/counts';
import { timeAgo } from '../../lib/format';
import type { Post } from '../../api/types';
import type { RootStackParamList } from '../../navigation/types';

/**
 * A clip in the Crush feed, dressed like a Facebook/Instagram post — not a reel.
 *
 * The feed is a column of posts you scroll past, the way you scroll a timeline:
 * a person's face and name at the top, their picture in the middle, the things
 * you can do with it underneath, and their words below that. A clip is just a
 * post whose picture moves.
 *
 *  · Header: the author's avatar, name and the time they posted, with Add up
 *    beside it when it is somebody you can follow.
 *  · The video, with a mute/unmute control in the corner. It plays while it is
 *    the card in front of you and pauses when you scroll past.
 *  · One action row: Crush (like), Comment, Share. Nothing else — the fuller
 *    rail (Pick, Repost, the sound) lives in Flow.
 *  · The caption under it, with a "see more" for the whole thing.
 *
 * Tapping the picture opens the post in Flow — the full-screen, reels-style
 * scroll. The Crush feed itself stays a timeline, not a reel.
 */
export function CrushClipCard({
  post,
  active,
  suggest,
}: {
  post: Post;
  active: boolean;
  suggest?: string | null;
  onDismissSuggest?: (term: string) => void;
}) {
  useTrackPostView(post.id, active, post.mine);
  const { colors } = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [muted, setMuted] = useState(true);
  const [expanded, setExpanded] = useState(false);
  const react = useReactToPost();
  const authorName = post.author.name;
  const playing = active && !commentsOpen && !shareOpen;
  const body = post.body ?? '';

  const open = () => navigation.navigate('PostViewer', { postId: post.id });
  const openAuthor = () => navigation.navigate('UserProfile', { id: post.author.id });

  return (
    <View
      style={{
        backgroundColor: colors.card,
        borderRadius: radius.lg,
        borderWidth: stroke.hairline,
        borderColor: colors.border,
        overflow: 'hidden',
        ...elevation.soft,
      }}
    >
      {/* ── Header: the person and the moment they posted ─────────────────── */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: space.sm, paddingTop: space.sm }}>
        <Pressable
          onPress={openAuthor}
          accessibilityRole="button"
          accessibilityLabel={`Open ${authorName}’s Space`}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}
        >
          <Avatar uri={post.author.photos[0]?.url ?? null} name={authorName} size={38} ring={post.author.verified ? 'gold' : undefined} />
          <View style={{ flexShrink: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <Txt variant="bodyStrong" numberOfLines={1}>{authorName}</Txt>
              <VerifiedBadge size={14} tier={post.author.badgeTier ?? (post.author.verified ? 'verified' : 'none')} />
            </View>
            <Txt variant="caption" color="textMuted" numberOfLines={1}>
              {[post.author.username ? `@${post.author.username}` : null, timeAgo(post.createdAt)].filter(Boolean).join(' · ')}
            </Txt>
          </View>
        </Pressable>
        {!post.mine && post.audience === 'everyone' ? <FollowButton id={post.author.id} name={post.author.name} compact /> : null}
      </View>

      {/* ── The video: tap to open in Flow; mute/unmute in the corner ─────── */}
      <View style={{ marginTop: space.sm, position: 'relative' }}>
        <Pressable onPress={open} accessibilityRole="button" accessibilityLabel={`Open ${authorName}’s clip in Flow`}>
          <EditedClip
            uri={mediaSource(mediaUrl(post.mediaUrl))}
            live={post.edit ?? null}
            autoPlay={playing}
            loop={playing}
            muted={muted}
            controls={false}
            holdToPause
            fallbackRatio={0.8}
            maxHeight={560}
            accessibilityLabel={`Clip by ${authorName}`}
          />
        </Pressable>
        <Pressable
          onPress={() => setMuted((v) => !v)}
          accessibilityRole="button"
          accessibilityLabel={muted ? `Unmute ${authorName}’s clip` : `Mute ${authorName}’s clip`}
          accessibilityState={{ selected: !muted }}
          hitSlop={6}
          style={({ pressed }) => ({
            position: 'absolute', right: 10, bottom: 10, width: 34, height: 34, borderRadius: 17,
            alignItems: 'center', justifyContent: 'center',
            backgroundColor: 'rgba(10,10,12,0.55)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)',
            opacity: pressed ? 0.75 : 1,
          })}
        >
          <Ionicons name={muted ? 'volume-mute' : 'volume-high'} size={16} color="#FFFFFF" />
        </Pressable>
      </View>

      {/* ── One action row: Crush, Comment, Share ─────────────────────────── */}
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.xs, paddingVertical: 2 }}>
        <View style={{ marginHorizontal: space.sm, paddingVertical: 2 }}>
          <ReactionButton
            myReaction={post.myReaction ?? (post.liked ? 'crush' : null)}
            count={post.likeCount}
            size={22}
            onReact={(kind) => react.mutate({ postId: post.id, liked: kind !== null, kind: kind ?? (post.myReaction ?? 'crush') })}
          />
        </View>
        <Action
          icon="chatbubble-outline"
          count={post.commentCount}
          label="Comments"
          noun="comments"
          onPress={() => setCommentsOpen(true)}
        />
        <Action icon="arrow-redo-outline" label="Share this post" onPress={() => setShareOpen(true)} />
        <View style={{ flex: 1 }} />
      </View>

      {/* ── The caption, with a "see more" for the whole thing ────────────── */}
      {body ? (
        <View style={{ paddingHorizontal: space.sm, paddingBottom: space.sm, paddingTop: 2 }}>
          <Txt variant="body" numberOfLines={expanded ? undefined : 2} style={{ lineHeight: 20 }}>
            <Txt variant="bodyStrong">{authorName} </Txt>
            <LinkText text={body} bare />
          </Txt>
          {!expanded && body.length > 90 ? (
            <Pressable onPress={() => setExpanded(true)} hitSlop={8} accessibilityRole="button" accessibilityLabel="See the whole caption" style={{ alignSelf: 'flex-start', marginTop: 2 }}>
              <Txt variant="small" color="textSecondary">see more</Txt>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <CommentsSheet
        post={post}
        visible={commentsOpen}
        onClose={() => setCommentsOpen(false)}
        searchTerm={suggest}
        onSearchTrend={() => { if (suggest) navigation.navigate('Search', { q: suggest }); }}
      />
      <ShareToWhisper visible={shareOpen} post={post} onClose={() => setShareOpen(false)} />
    </View>
  );
}

/** One thing you can do with a post, shown under it: a glyph and its count. */
function Action({
  icon,
  count,
  label,
  noun,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  count?: number;
  label: string;
  noun?: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const spoken = count !== undefined && noun ? spokenCount(count, noun.replace(/s$/, ''), noun) : '';
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={spoken ? `${label}, ${spoken}` : label}
      hitSlop={6}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: space.sm, borderRadius: radius.sm, opacity: pressed ? 0.55 : 1 })}
    >
      <Ionicons name={icon} size={19} color={colors.textSecondary} />
      {count === undefined || count === 0 ? null : (
        <Txt variant="numeric" color="textSecondary">{formatCount(count)}</Txt>
      )}
    </Pressable>
  );
}
