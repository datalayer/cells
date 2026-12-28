/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The split view, drawn: its toggle, and the two sides.
 *
 * The first side is what the page shows anyway, and stays mounted where it
 * is when the view splits and when it closes: its grid and its connection
 * are not made again. The second side is made when the view splits and
 * unmounted when it closes: off, it costs nothing.
 *
 * Both sides fill the height they are given, each scrolling its own grid.
 * Split, the collaborators of each side list the person of that side too
 * (`CollaborationSelfContext`, read by `<CollaborationStatus>`).
 *
 * @module chrome/SplitView
 */

import { Box } from '@datalayer/primer-addons';
import { Text, ToggleSwitch } from '@primer/react';
import { createContext, type JSX, type ReactNode, useId } from 'react';
import type { SplitViewOffer, SplitViewUser } from './splitViewState.js';

/**
 * Who the local person is on this side of a split view, for the list of
 * collaborators to show them first; `null` elsewhere, where the list is of
 * the others only.
 */
export const CollaborationSelfContext = createContext<SplitViewUser | null>(null);

/** The props of `<SplitViewToggle>`. */
export interface SplitViewToggleProps {
  /** What the page offers: nothing is drawn when `hidden`. */
  readonly offer: SplitViewOffer;
  /** The view is split. */
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
  /** Why it cannot be switched, when `unavailable`. */
  readonly unavailable: string;
}

/** The Split view switch of the toolbar: on, off, or said unavailable with the reason. Nothing when hidden. */
export function SplitViewToggle(props: SplitViewToggleProps): JSX.Element | null {
  const label = useId();
  if (props.offer === 'hidden') return null;
  return (
    <Box
      data-split-view-toggle={props.offer}
      title={props.offer === 'unavailable' ? props.unavailable : undefined}
      style={{ display: 'flex', alignItems: 'center', gap: 8 }}
    >
      <Text id={label} sx={{ fontSize: 1, color: 'fg.muted' }}>
        Split view
      </Text>
      <ToggleSwitch
        size="small"
        aria-labelledby={label}
        checked={props.checked}
        disabled={props.offer === 'unavailable'}
        onClick={() => props.onChange(!props.checked)}
        statusLabelPosition="end"
      />
    </Box>
  );
}

/** The props of `<SplitView>`. */
export interface SplitViewProps {
  /** The view is split. */
  readonly split: boolean;
  /** Who the person is on each side: needed while the view is split. */
  readonly people?: { readonly first: SplitViewUser; readonly second: SplitViewUser };
  /** The second side: called, and mounted, only while the view is split. */
  readonly second: () => ReactNode;
  /** The first side: what the page shows without a split. */
  readonly children: ReactNode;
}

/** The page in one pane or two: the second side beside the first when split, each pane on the same room. */
export function SplitView(props: SplitViewProps): JSX.Element {
  const { split, people } = props;
  if (split && people === undefined)
    throw new Error('A split view needs who the person is on each side (`people`).');
  return (
    <Box
      data-split-view={split ? 'on' : 'off'}
      style={{
        height: '100%',
        ...(split
          ? { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 16 }
          : {}),
      }}
    >
      <Box data-split-view-side="first" style={{ height: '100%', minWidth: 0, minHeight: 0 }}>
        <CollaborationSelfContext.Provider value={split && people ? people.first : null}>
          {props.children}
        </CollaborationSelfContext.Provider>
      </Box>
      {split && people !== undefined && (
        <Box
          data-split-view-side="second"
          style={{
            height: '100%',
            minWidth: 0,
            minHeight: 0,
            paddingLeft: 16,
            borderLeft: '1px solid var(--borderColor-default)',
          }}
        >
          <CollaborationSelfContext.Provider value={people.second}>
            {props.second()}
          </CollaborationSelfContext.Provider>
        </Box>
      )}
    </Box>
  );
}
