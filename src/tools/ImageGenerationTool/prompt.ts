export const IMAGE_GENERATION_TOOL_NAME = "ImageGeneration";

export function getImageGenerationPrompt(): string {
  return `
- Allows Maximo to generate new images and edit existing ones using the connected Maximo AI backend's image tool
- Runs through the backend (Maximo AI API / MyTabulon) in a single API call
- Use this tool when the user asks for an image, illustration, logo, concept art, or any visual asset, or wants to change, restyle, combine, or build on an existing image
- Returns the image URL(s) which Maximo should present to the user as markdown links/images

Generating:
  - Provide a detailed, descriptive prompt (subject, style, composition, lighting)

Editing (MyTabulon logins only):
  - Pass the source images in images: local file paths, http(s) URLs, or data: URIs, up to 10. Supplying any image makes the request an edit, even if the user said generate, create, or draw.
  - For files already in the MyTabulon workspace, pass source_document_ids. An edit result's document IDs can be used to keep editing it.
  - Describe the change ("replace the background with a snowy mountain") rather than re-describing the whole scene
  - Leave aspect_ratio unset or "auto" so the output follows the first source image

Controls, all optional:
  - aspect_ratio: "auto", "21:9", "2:1", "16:9", "3:2", "7:5", "4:3", "5:4", "1:1", "4:5", "3:4", "5:7", "2:3", "9:16", "1:2", "9:21"
  - resolution: "512", "1K", "1.5K", "2K", "4K" (the plan sets the maximum; size is an older name for the same thing)
  - output_count: 1-8 images, capped by the plan
  - model: "mini" for fast everyday work, "pro" for premium, text-heavy, or brand-accurate work, "auto" to let the plan decide
  - output_format: "png" (default), "jpg", or "webp"; output_quality: 0-100 for jpg and webp
  - grounding: research the prompt on the web first. Useful for real people, places, and products. Off by default for edits.
  - safety_tolerance: 0 (strictest) to 2 (default)
  - title: a short name for the saved file

Results:
  - After the tool returns, include each image in your response using markdown: ![description](exact_url_from_tool_result)
  - CRITICAL: You MUST copy the URL(s) exactly as returned in the tool result text (lines like "Image 1 URL: https://..."). NEVER invent, guess, or reconstruct a URL — this includes https://example.com, https://via.placeholder.com, https://placehold.co, https://picsum.photos, or any placeholder. If you use any hallucinated/reconstructed/placeholder URL the image will be broken and the task fails.
  - Use the full URL exactly as returned - verbatim, one markdown image per URL. Do NOT shorten, re-encode, or change any part of it.
  - If the tool result contains "No images were returned" you MUST tell the user the reason it gives and MUST NOT output any ![...](https://...) at all.
`;
}
