import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { followMember, followStatus, unfollowMember } from '../../api/service';
import { useToast } from '../Toast';
import { LinearGradient } from 'expo-linear-gradient';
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
import { useReactToPost, useMe } from '../../api/hooks';
import { mediaUrl } from '../../api/client';
import { mediaSource } from '../../lib/mediaHost';
import { useTrackPostView } from '../../lib/useTrackPostView';
import { useTheme } from '../../theme/ThemeProvider';
import { space } from '../../theme/tokens';
import { formatCount, spokenCount } from '../../lib/counts';
import { timeAgo } from '../../lib/format';
import type { Post } from '../../api/types';
import type { RootStackParamList } from '../../navigation/types';

/**
 * A clip in the Crush feed, played full-bleed with everything laid over the
 * picture itself — not boxed into a card.
 *
 * The video runs edge to edge. Over its foot sit the person (avatar, name, the
 * time they posted), their caption with a "see more", and the three things you
 * can do with it — Crush, Comment, Share. A mute/unmute control lives in the top
 * corner. Nothing is framed or carded; the words and controls are scrims over the
 * moving picture, the way a reel carries its footer.
 *
 * The sound disc is NOT here — it belongs to Flow, under Share at the right
 * corner. Tapping the picture opens the clip in Flow, the full-screen reels
 * scroll. Comments are read and written from the comment icon, which lifts the
 * one comment sheet.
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
    /* Escape the feed's side padding so the picture is truly edge to edge. */
    <View style={{ marginHorizontal: -space.md, position: 'relative', backgroundColor: '#05060f' }}>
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
          maxHeight={440}
          accessibilityLabel={`Clip by ${authorName}`}
        />
      </Pressable>

      {/* A scrim so the footer reads over any frame. */}
      <LinearGradient
        pointerEvents="none"
        colors={['rgba(7,7,8,0)', 'rgba(7,7,8,0.45)', 'rgba(7,7,8,0.82)']}
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 170 }}
      />

      {/* Mute / unmute, top corner. */}
      <Pressable
        onPress={() => setMuted((v) => !v)}
        accessibilityRole="button"
        accessibilityLabel={muted ? `Unmute ${authorName}’s clip` : `Mute ${authorName}’s clip`}
        accessibilityState={{ selected: !muted }}
        hitSlop={6}
        style={({ pressed }) => ({
          position: 'absolute', top: 12, right: 12, width: 36, height: 36, borderRadius: 18,
          alignItems: 'center', justifyContent: 'center',
          backgroundColor: 'rgba(10,10,12,0.55)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.22)',
          opacity: pressed ? 0.75 : 1,
        })}
      >
        <Ionicons name={muted ? 'volume-mute' : 'volume-high'} size={17} color="#FFFFFF" />
      </Pressable>

      {/* ── The footer, laid over the picture ─────────────────────────────── */}
      <View style={{ position: 'absolute', left: space.md, right: space.md, bottom: space.sm }}>
        {/* The person and the moment they posted. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, marginBottom: 8 }}>
          <Pressable
            onPress={openAuthor}
            accessibilityRole="button"
            accessibilityLabel={`Open ${authorName}’s Space`}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 9, flex: 1, minWidth: 0 }}
          >
            <Avatar uri={post.author.photos[0]?.url ?? null} name={authorName} size={34} ring={post.author.verified ? 'gold' : undefined} />
            <View style={{ flexShrink: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <Txt variant="bodyStrong" numberOfLines={1} style={{ color: '#FFFFFF', flexShrink: 1 }}>{authorName}</Txt>
                <VerifiedBadge size={13} tier={post.author.badgeTier ?? (post.author.verified ? 'verified' : 'none')} />
                {!post.mine ? <AddUpBadge id={post.author.id} name={authorName} /> : null}
              </View>
              <Txt variant="caption" color="textMuted" numberOfLines={1}>
                {[post.author.username ? `@${post.author.username}` : null, timeAgo(post.createdAt)].filter(Boolean).join(' · ')}
              </Txt>
            </View>
          </Pressable>
        </View>

        {/* The caption, with a "see more" for the whole thing. */}
        {body ? (
          <View style={{ marginBottom: 10 }}>
            <Txt variant="body" numberOfLines={expanded ? undefined : 2} style={{ lineHeight: 20, color: '#FFFFFF' }}>
              <LinkText text={body} bare />
            </Txt>
            {!expanded && body.length > 90 ? (
              <Pressable onPress={() => setExpanded(true)} hitSlop={8} accessibilityRole="button" accessibilityLabel="See the whole caption" style={{ alignSelf: 'flex-start', marginTop: 2 }}>
                <Txt variant="small" color="textSecondary">see more</Txt>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {/* One action row: Crush, Comment, Share. */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.lg }}>
          <View style={{ alignItems: 'center', gap: 3 }}>
            <ReactionButton
              myReaction={post.myReaction ?? (post.liked ? 'crush' : null)}
              count={post.likeCount}
              size={24}
              framed
              onReact={(kind) => react.mutate({ postId: post.id, liked: kind !== null, kind: kind ?? (post.myReaction ?? 'crush') })}
            />
          </View>
          <OverlayAction icon="chatbubble-ellipses-outline" count={post.commentCount} label="Comments" noun="comments" onPress={() => setCommentsOpen(true)} />
          <OverlayAction icon="arrow-redo-outline" label="Share this post" onPress={() => setShareOpen(true)} />
        </View>
      </View>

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

/** One thing you can do with a clip, laid over the picture: a white glyph + count. */
function OverlayAction({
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
  const spoken = count !== undefined && noun ? spokenCount(count, noun.replace(/s$/, ''), noun) : '';
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={spoken ? `${label}, ${spoken}` : label}
      hitSlop={6}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, opacity: pressed ? 0.55 : 1 })}
    >
      <Ionicons name={icon} size={24} color="#FFFFFF" />
      {count === undefined || count === 0 ? null : (
        <Txt variant="numeric" style={{ color: '#FFFFFF', fontWeight: '600' }}>{formatCount(count)}</Txt>
      )}
    </Pressable>
  );
}

/** A small red ➕ beside the name. Tap to add the person up; once added it reads
    as a check, not a button with a word on it. Tapping again lets them go. */
function AddUpBadge({ id, name }: { id: number; name: string }) {
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const stats = useQuery({ queryKey: ['holup-follow-status', me.data?.id, id], queryFn: () => followStatus(id), enabled: !!me.data?.id && me.data.id !== id, staleTime: 20_000 });
  const following = !!stats.data;
  const change = useMutation({
    mutationFn: async () => (following ? (await unfollowMember(id), null) : await followMember(id)),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['holup-follow-status'] }); },
    onError: (e) => toast({ kind: 'error', title: 'Couldn’t add up', message: (e as Error).message }),
  });
  return (
    <Pressable
      onPress={() => change.mutate()}
      accessibilityRole="button"
      accessibilityLabel={following ? `Added up ${name}. Tap to let go` : `Add up ${name}`}
      accessibilityState={{ selected: following }}
      hitSlop={6}
      style={({ pressed }) => ({
        width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center',
        backgroundColor: following ? 'rgba(255,61,127,0.28)' : '#FF3D7F',
        borderWidth: following ? 1 : 0, borderColor: '#FF3D7F',
        opacity: pressed || change.isPending ? 0.6 : 1,
      })}
    >
      <Ionicons name={following ? 'checkmark' : 'add'} size={14} color={following ? '#FF3D7F' : '#FFFFFF'} />
    </Pressable>
  );
}
