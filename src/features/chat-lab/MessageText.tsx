/**
 * Theme-aware text formatting for Converse replies.
 *
 * The answer text itself is unchanged. This component only adds light visual
 * structure (labels, bullets, bold and inline code) using the shared text
 * tokens, so the same reply reads clearly in every seasonal palette.
 */
import React from 'react';

const INLINE_TOKEN_RE = /(\*\*[^*]+\*\*|`[^`]+`|https?:\/\/[^\s)]+)/g;
const LIST_ITEM_RE = /^[-•*]\s+(.*)$/;
const LABEL_RE = /^([A-Z][A-Za-z][A-Za-z /-]{1,28}):\s+(.*)$/;

const renderInline = (value: string): React.ReactNode[] =>
  value
    .split(INLINE_TOKEN_RE)
    .filter((part) => part.length > 0)
    .map((part, index) => {
      if (part.startsWith('**') && part.endsWith('**')) {
        return (
          <strong key={index} className="vdb-message-strong">
            {part.slice(2, -2)}
          </strong>
        );
      }
      if (part.startsWith('`') && part.endsWith('`')) {
        return (
          <code key={index} className="vdb-message-code">
            {part.slice(1, -1)}
          </code>
        );
      }
      if (/^https?:\/\//i.test(part)) {
        return (
          <a key={index} href={part} target="_blank" rel="noreferrer" className="underline underline-offset-2">
            {part}
          </a>
        );
      }
      return <React.Fragment key={index}>{part}</React.Fragment>;
    });

interface MessageTextProps {
  text: string;
  className?: string;
}

export const MessageText: React.FC<MessageTextProps> = ({ text, className = '' }) => {
  const lines = text.replace(/\r\n/g, '\n').split('\n');

  return (
    <div className={`vdb-chat-reply${className ? ` ${className}` : ''}`}>
      {lines.map((rawLine, index) => {
        const line = rawLine.trim();
        if (!line) {
          return <div key={index} aria-hidden="true" />;
        }

        const listItem = line.match(LIST_ITEM_RE);
        if (listItem) {
          return (
            <p key={index} className="vdb-message-list-item">
              <span className="vdb-message-bullet" aria-hidden="true">
                •
              </span>
              <span>{renderInline(listItem[1])}</span>
            </p>
          );
        }

        const labelled = line.match(LABEL_RE);
        if (labelled) {
          return (
            <p key={index}>
              <span className="vdb-message-label">{labelled[1]}:</span>
              {renderInline(labelled[2])}
            </p>
          );
        }

        return <p key={index}>{renderInline(line)}</p>;
      })}
    </div>
  );
};
