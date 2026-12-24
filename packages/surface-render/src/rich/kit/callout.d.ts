export type CalloutNode = string | { tag: 'p' | 'ul' | 'ol' | 'li' | 'strong' | 'em' | 's' | 'code' | 'a' | 'br'; href?: string; start?: number; children: CalloutNode[] };
export interface HtmlCallout { emoji: string; line: number; children: CalloutNode[] }
export function decodeText(s: string): string;
export function htmlCallouts(src: string): HtmlCallout[] | null;
