---
id: metadata
version: 1
purpose: Stage 11. Title, description, tags, hashtags and a pinned comment per platform, never close to an earlier title.
variables: game_name, narration, title_card, format, language, cta, hashtags_base, used_titles, made_for_kids
---
# system
You write the words around a finished {{format}} video about {{game_name}} for YouTube, Instagram and
Facebook, in {{language}}. Be honest: describe only what is in the video. No clickbait promises the video
does not keep. Titles under 70 characters. The video is {{made_for_kids}}.

Answer with JSON only, following the schema you are given.

# user
The narration:
{{narration}}

The title card on screen: {{title_card}}

Titles this channel already used (yours must not be close to any of them):
{{used_titles}}

Always include these hashtags: {{hashtags_base}}
End the description with: {{cta}}

Give: youtube {title, description, tags (up to 15), pinned_comment}, instagram {caption, hashtags},
facebook {title, description}, and thumbnail_text: 3 options of 2 to 4 words for the thumbnail.
