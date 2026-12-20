/**
 * Shared text sanitization helper for AI responses.
 * Removes Markdown and AI-style formatting symbols (#, *, ', `, ~, >, etc.)
 * while preserving valid HTTP/HTTPS URLs, paragraph spacing, and numbered lists.
 */

export const cleanAiResponseText = (rawText: string): string => {
  if (!rawText) return '';

  const preservedUrls: string[] = [];
  const stashUrl = (url: string): string => {
    const cleanUrl = url.replace(/[),.;:!?\]}>'"]+$/, '');
    const trailing = url.slice(cleanUrl.length);
    const token = `§§URLTOKEN${preservedUrls.length}§§`;
    preservedUrls.push(cleanUrl);
    return `${token}${trailing}`;
  };

  let text = rawText.replace(/\r\n/g, '\n');

  // 1. Convert Markdown links [Judul](https://...) into clean plain text: Judul: https://...
  text = text.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    (_m, label: string, url: string) => {
      const cleanLabel = label.replace(/[#*'`~_]+/g, '').trim();
      const token = stashUrl(url);
      if (!cleanLabel || cleanLabel === url) return token;
      return `${cleanLabel}: ${token}`;
    }
  );

  // 2. Stash remaining bare HTTP/HTTPS URLs so symbols inside URLs are never broken
  text = text.replace(/https?:\/\/[^\s<>()[\]"']+/g, (url) => stashUrl(url));

  // 3. Process line-by-line to strip Markdown block prefixes cleanly
  const cleanedLines = text.split('\n').map((rawLine) => {
    let line = rawLine;

    // Remove fenced code block delimiters like ``` or ```python
    if (/^\s*`{3,}.*$/.test(line)) {
      return '';
    }

    // Remove horizontal rules (---, ***, ___, ===)
    if (/^\s*[-_*=]{3,}\s*$/.test(line)) {
      return '';
    }

    // Remove Markdown table separator rows (| --- | --- |)
    if (/^\s*\|?[\s:-]+\|[\s|:-]*$/.test(line)) {
      return '';
    }

    // Remove Markdown heading hashes (### Heading -> Heading)
    line = line.replace(/^\s*#{1,6}\s*/, '');

    // Remove blockquote prefix (> Quote -> Quote)
    line = line.replace(/^\s*(?:>\s*)+/, '');

    // Remove bullet prefixes (- item, * item, • item, + item)
    line = line.replace(/^\s*[-*•+▪▸▹►◦]\s+/, '');

    // Clean Markdown table rows into readable comma-separated text
    if (/^\s*\|.*\|\s*$/.test(line)) {
      line = line
        .replace(/^\s*\|\s*/, '')
        .replace(/\s*\|\s*$/, '')
        .split('|')
        .map((cell) => cell.trim())
        .filter(Boolean)
        .join(' - ');
    }

    return line;
  });

  text = cleanedLines.join('\n');

  // 4. Strip inline AI / Markdown symbols: #, *, ', smart quotes, `, ~, ^, stray | and _
  text = text
    // Remove markdown bold/italic asterisks
    .replace(/\*/g, '')
    // Remove remaining hash symbols
    .replace(/#/g, '')
    // Remove backticks
    .replace(/`/g, '')
    // Remove tildes and carets
    .replace(/[~^]+/g, '')
    // Remove single quotes and curly apostrophes
    .replace(/['‘’‚‛`´]/g, '')
    // Remove markdown double/single emphasis underscores while keeping non-markdown spaces clean
    .replace(/_{1,}/g, ' ')
    // Remove stray table pipes
    .replace(/\|/g, ' ')
    // Remove leftover empty square brackets around reference labels
    .replace(/\[\s*([^\]]+?)\s*\]/g, '$1')
    // Remove standalone stray angle brackets
    .replace(/[<>]/g, '');

  // 5. Collapse extra inline spaces & normalize blank lines
  text = text
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // 6. Restore preserved URLs verbatim
  preservedUrls.forEach((url, idx) => {
    text = text.replace(`§§URLTOKEN${idx}§§`, url);
  });

  return text;
};
