---
name: WhatsApp sound-sticker wire format
description: Compatibility context for sending WhatsApp stickers that carry embedded audio through Baileys.
---

The sound-sticker format is not yet represented in the installed Baileys protobuf schema. Community observations identify a wrapper at `Message` field 134, with the sticker inside wrapper field 1; `StickerMessage` field 24 is a zero-valued varint and field 26 carries an ordinary Opus/Ogg `AudioMessage`. Keep the custom encoder scoped only to explicitly marked sticker messages.

**Why:** The bot depends on Baileys 7.0.0-rc14, which silently drops unknown protobuf fields. Sending a normal sticker and a separate audio message does not create the native tap-to-play sticker. The user confirmed the experimental sender works in their WhatsApp. WhatsApp's published animated-sticker guidance is 500 KB and 10 seconds; full 40-second sound stickers are an experimental extension and may render differently across clients.

**How to apply:** Preserve the normal sticker media type at the stanza level and embed audio as `audio/ogg; codecs=opus` with `ptt` unset. For the experimental video path, keep animation and audio aligned up to 40 seconds, sample across the clip, and budget for 250 frames and 500 KB; keep image-plus-audio at 10 seconds and ordinary video stickers at 5 seconds. Add EXIF through the WebP muxer so animation frames are not re-encoded. Replace the protobuf workaround with Baileys' typed fields when native support lands; do not expand it to ordinary messages.
