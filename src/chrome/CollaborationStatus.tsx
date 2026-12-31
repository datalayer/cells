/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * Who else is in the spreadsheet's room, and how the room stands (§3.9):
 * the collaborators as avatars in their colours (primer-addons'
 * `Collaborators`), each a button that goes to their active cell, and a
 * sentence when the room keeps this peer from typing (joining, view only,
 * offline, closed). Nothing is drawn for a spreadsheet that is in no room.
 *
 * It re-renders when the presence or the room's state changes, never on a
 * cell edit: the grid beside it is not touched.
 *
 * On a side of a split view (`<SplitView>`), the person of that side is
 * listed first, before the others.
 *
 * @module chrome/CollaborationStatus
 */

import { Box, Collaborators } from '@datalayer/primer-addons';
import { AlertIcon, EyeIcon, PlugIcon, SyncIcon } from '@primer/octicons-react';
import { Text, ThemeProvider } from '@primer/react';
import { useContext, useMemo } from 'react';
import { useCollaboration } from '../react/hooks.js';
import { collaborationNotice, type CollaborationNotice } from '../react/messages.js';
import { CollaborationSelfContext } from './SplitView.js';

/** The props of `<CollaborationStatus>`: how many avatars before "+N", and their size. */
export interface CollaborationStatusProps {
  readonly max?: number;
  readonly size?: number;
  readonly 'aria-label'?: string;
}

const ICONS = { waiting: SyncIcon, view: EyeIcon, offline: PlugIcon, error: AlertIcon } as const;

function Notice({ notice }: { notice: CollaborationNotice }) {
  const Icon = ICONS[notice.tone];
  return (
    <Box
      role={notice.tone === 'error' ? 'alert' : 'status'}
      data-cells-collaboration-notice={notice.tone}
      sx={{
        display: 'flex',
        alignItems: 'center',
        gap: 1,
        color: notice.tone === 'error' ? 'danger.fg' : 'fg.muted',
        fontSize: 0,
      }}
    >
      <Icon size={14} />
      <Text>{notice.text}</Text>
    </Box>
  );
}

/** The room of the nearest `<CellsProvider>`'s model: its collaborators and its state. */
export function CollaborationStatus(props: CollaborationStatusProps) {
  const { state, collaborators, goTo } = useCollaboration();
  // On a side of a split view, the person of that side is listed too, first.
  const self = useContext(CollaborationSelfContext);
  const list = useMemo(() => {
    const others = collaborators.map((c) => ({
      id: c.id,
      name: c.name,
      color: c.color,
      ...(c.avatarUrl !== undefined ? { avatarUrl: c.avatarUrl } : {}),
      focused: c.focused,
      detail: c.detail,
    }));
    if (self === null) return others;
    return [
      {
        id: self.id,
        name: self.name,
        color: self.color,
        ...(self.avatarUrl !== undefined ? { avatarUrl: self.avatarUrl } : {}),
        focused: true,
        detail: 'This side',
      },
      ...others,
    ];
  }, [collaborators, self]);
  if (state === null) return null;
  const notice = collaborationNotice(state);
  return (
    <ThemeProvider>
      <Box
        data-cells-collaboration=""
        sx={{ display: 'flex', alignItems: 'center', gap: 2, marginInlineStart: 'auto' }}
      >
        {notice !== null && <Notice notice={notice} />}
        <Collaborators
          collaborators={list}
          max={props.max}
          size={props.size}
          loading={!state.synced && state.status !== 'closed'}
          onSelect={(c) => goTo(c.id)}
          aria-label={props['aria-label'] ?? 'Collaborators'}
        />
      </Box>
    </ThemeProvider>
  );
}
