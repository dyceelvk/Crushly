import { FollowButton } from '../FollowButton';
import React, { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Txt } from '../Txt';
import { Avatar } from '../Photo';
import { VerifiedBadge } from '../Badges';
import { EditedClip } from '../EditedClip';
import { CommentsSheet } from './CommentsSheet';
import { ReactionButton } from './Reactions';
import { ShareToWhisper } from '../ShareToWhisper';
import { RepostAttribution } from './RepostAttribution';
import { LinkText } from '../LinkText';
import { useReactToPost, useSavePost } from '../../api/hooks';
import { mediaUrl } from '../../api/client';
import { mediaSource } from '../../lib/mediaHost';
import { useTrackPostView } from '../../lib/useTrackPostView';
import { useToast } from '../Toast';
import { useTheme } from '../../theme/ThemeProvider';
import { radius } from '../../theme/tokens';
import { formatCount } from '../../lib/counts';
import type { Post } from '../../api/types';
import type { RootStackParamList } from '../../navigation/types';

/**
 * A clip in the All Crush Feed, dressed the way the owner asked: TikTok's
 * furniture, Instagram's face.
 *
 *  · The picture is the card. No frame, no cover, no tall panel — the video's
 *    own shape, with a scrim only under the words.
 *  · A vertical action rail down the right edge (Crush, Comment, Pick, Share),
 *    each a glyph with its count beneath, the way TikTok stacks them. The
 *    spinning sound disc is NOT here — it belongs to Flow, below Share.
 *  · The author keeps Instagram's place: bottom-left, avatar beside the name,
 *    Add up next to it.
 *  · The caption is TikTok's bottom footer, hashtags live, with a "more" that
 *    opens the whole thing.
 *  · The trending term is a Search bar across the foot, not a chip over the
 *    picture — the door into Search, exactly where the reference puts it.
 *
 * Tapping the picture opens the post in Flow, where the full rail and the sound
 * disc live.
 */
export function CrushClipCard({
  post,
  active,
  suggest,
  onDismissSuggest,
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
  const keep = useSavePost();
  const toast = useToast();
  const authorName = post.author.name;
  const playing = active && !commentsOpen && !shareOpen;
  const body = post.body ?? '';

  const open = () => navigation.navigate('PostViewer', { postId: post.id });
  const toggleKeep = async () => {
    try {
      await keep.mutateAsync({ postId: post.id, saved: !post.saved });
    } catch (e) {
      toast({ kind: 'error', title: 'Not kept', message: (e as Error).message });
    }
  };

  return (
    <View style={{ borderRadius: radius.lg, overflow: 'hidden', backgroundColor: '#000' }}>
      <Pressable
        onPress={open}
        accessibilityRole="button"
        accessibilityLabel={`Open ${authorName}’s clip in Flow`}
        style={{ width: '100%' }}
      >
        <EditedClip
          uri={mediaSource(mediaUrl(post.mediaUrl))}
          live={post.edit ?? null}
          autoPlay={playing}
          loop
          muted={muted}
          controls={false}
          holdToSpeed
          fallbackRatio={0.8}
          maxHeight={560}
          accessibilityLabel={`Clip by ${authorName}`}
        />
      </Pressable>

      {/* Volume, tucked in the top corner so the right edge belongs to the rail. */}
      <Pressable
        onPress={(event) => { event.stopPropagation(); setMuted((v) => !v); }}
        accessibilityRole="button"
        accessibilityLabel={muted ? `Unmute ${authorName}’s clip` : `Mute ${authorName}’s clip`}
        accessibilityState={{ selected: !muted }}
        hitSlop={6}
        style={({ pressed }) => ({ position: 'absolute', top: 10, right: 10, width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(10,10,12,0.5)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)', opacity: pressed ? 0.75 : 1, zIndex: 15 })}
      >
        <Ionicons name={muted ? 'volume-mute' : 'volume-high'} size={15} color="#FFFFFF" />
      </Pressable>

      {/* ------------------------------------------------ the right-hand rail */}
      <View pointerEvents="box-none" style={{ position: 'absolute', right: 6, bottom: 8, alignItems: 'center', gap: 10, zIndex: 12 }}>
        <View style={{ alignItems: 'center', gap: 2 }}>
          <ReactionButton
            myReaction={post.myReaction ?? (post.liked ? 'crush' : null)}
            size={26}
            onDark
            onReact={(kind) => react.mutate({ postId: post.id, liked: kind !== null, kind: kind ?? (post.myReaction ?? 'crush') })}
          />
          <RailCount>{formatCount(post.likeCount)}</RailCount>
        </View>
        <RailItem icon="chatbubble-ellipses-outline" count={formatCount(post.commentCount)} label="Comments" onPress={() => setCommentsOpen(true)} />
        <RailItem
          icon={post.saved ? 'bookmark' : 'bookmark-outline'}
          tint={post.saved ? colors.gold : '#FFFFFF'}
          count={post.saved ? 'Picked' : 'Pick'}
          label={post.saved ? 'Remove this Pick' : 'Pick this post'}
          onPress={() => void toggleKeep()}
        />
        <RailItem icon="arrow-redo-outline" count="Share" label="Share this post" onPress={() => setShareOpen(true)} />
      </View>

      {/* ------------------------------------- the footer: Instagram face, TikTok words */}
      <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}>
        <LinearGradient
          pointerEvents="none"
          colors={['rgba(7,7,8,0)', 'rgba(7,7,8,0.45)', 'rgba(7,7,8,0.85)']}
          style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 150 }}
        />
        <View style={{ paddingLeft: 12, paddingRight: 74, paddingBottom: 12, paddingTop: 8 }} pointerEvents="box-none">
          {post.repostedBy ? (
            <RepostAttribution
              post={post}
              dark
              onOpen={() => navigation.navigate('UserProfile', { id: post.repostedBy!.id })}
            />
          ) : null}
          {/* Instagram-style author: avatar beside the name, Add up alongside. */}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 }}>
            <Pressable
              onPress={() => navigation.navigate('UserProfile', { id: post.author.id })}
              accessibilityRole="button"
              accessibilityLabel={`Open ${authorName}’s Space`}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }}
            >
              <Avatar uri={post.author.photos[0]?.url ?? null} name={authorName} size={34} ring={post.author.verified ? 'gold' : undefined} />
              <Txt variant="bodyStrong" numberOfLines={1} color="#FFFFFF">{authorName}</Txt>
              <VerifiedBadge size={12} tier={post.author.badgeTier ?? (post.author.verified ? 'verified' : 'none')} />
            </Pressable>
            {!post.mine && post.audience === 'everyone' ? <FollowButton id={post.author.id} name={post.author.name} compact /> : null}
          </View>

          {/* TikTok caption footer: live hashtags, a "more" for the whole thing. */}
          {body ? (
            <View>
              <Txt variant="body" numberOfLines={expanded ? undefined : 2} color="#FFFFFF" style={{ lineHeight: 19, fontSize: 13.5 }}>
                <LinkText text={body} bare />
              </Txt>
              {!expanded && body.length > 90 ? (
                <Pressable onPress={() => setExpanded(true)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Read the whole caption" style={{ alignSelf: 'flex-start', marginTop: 2 }}>
                  <Txt variant="caption" color="rgba(255,255,255,0.72)">more</Txt>
                </Pressable>
              ) : null}
            </View>
          ) : null}

          {/* The trending term, as TikTok's Search bar across the foot. */}
          {suggest ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 9, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, backgroundColor: 'rgba(18,18,22,0.72)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' }}>
              <Pressable
                onPress={() => navigation.navigate('Search', { q: suggest })}
                accessibilityRole="button"
                accessibilityLabel={`Search for ${suggest}`}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}
              >
                <Ionicons name="search" size={14} color="#FFFFFF" />
                <Txt variant="caption" color="#FFFFFF" numberOfLines={1} style={{ flex: 1 }}>Search · {suggest}</Txt>
                <Ionicons name="chevron-forward" size={14} color="rgba(255,255,255,0.7)" />
              </Pressable>
              {onDismissSuggest ? (
                <Pressable onPress={() => onDismissSuggest(suggest)} accessibilityRole="button" accessibilityLabel={`Dismiss suggestion ${suggest}`} hitSlop={8}>
                  <Ionicons name="close" size={14} color="rgba(255,255,255,0.7)" />
                </Pressable>
              ) : null}
            </View>
          ) : null}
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

/** A count under a rail glyph — white, with a soft shadow so it reads on any frame. */
function RailCount({ children }: { children: React.ReactNode }) {
  return (
    <Txt variant="numeric" style={{ fontSize: 11, lineHeight: 12, color: '#FFFFFF', textShadowColor: 'rgba(0,0,0,0.55)', textShadowRadius: 4 }}>
      {children}
    </Txt>
  );
}

/** One TikTok-style rail control: a glyph with its count beneath. */
function RailItem({
  icon,
  count,
  label,
  tint = '#FFFFFF',
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>['name'];
  count: string;
  label: string;
  tint?: string;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={8} style={{ alignItems: 'center', gap: 2 }}>
      <Ionicons name={icon} size={26} color={tint} />
      <RailCount>{count}</RailCount>
    </Pressable>
  );
}
