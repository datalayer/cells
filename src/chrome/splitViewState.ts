/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The split view of a workbook's room: the same workbook open twice on one
 * page, side by side, each side with its own connection to the room, so one
 * signed-in person sees what two collaborators see of each other.
 *
 * A room's collaborators are one per user id, whatever their tabs, and never
 * the local person. The second connection is therefore somebody else for the
 * room: the same name, colour and avatar under an id of its own. Each side
 * then lists the other and draws its selection, through the path any two
 * collaborators take.
 *
 * Nothing of a room is loaded here: what a page's header and its tests read.
 *
 * @module chrome/splitViewState
 */

/** Who a connection is in a room, as a room's options say it. */
export interface SplitViewUser {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly avatarUrl?: string;
}

/** What follows the person's id in the id of their second connection. */
export const SPLIT_VIEW_ID_SUFFIX = '#split-view';

/** Who the second connection is in the room: the same person, told apart by its id alone. */
export const splitViewUser = <U extends SplitViewUser>(user: U): U => ({
  ...user,
  id: `${user.id}${SPLIT_VIEW_ID_SUFFIX}`,
});

/**
 * What the page offers of the split view: no toggle (`hidden`: nobody is
 * signed in, or no workbook is open), a toggle that cannot be switched
 * (`unavailable`: the open workbook is in no room) or one that can
 * (`available`). A room is the server's, for a workbook it keeps, or the
 * spreadsheet's own on its space's service, for a workbook of a space: both
 * are offered alike.
 */
export type SplitViewOffer = 'hidden' | 'unavailable' | 'available';

/** Whether Split view is offered on a page: hidden, said unavailable, or available. */
export const splitViewOffer = (page: {
  /** Somebody is signed in. */
  readonly signedIn: boolean;
  /** A workbook is open. */
  readonly open: boolean;
  /** The open workbook is in a room: the server's, or its space's. */
  readonly room: boolean;
}): SplitViewOffer =>
  !page.signedIn || !page.open ? 'hidden' : page.room ? 'available' : 'unavailable';

/** Whether the view is split: asked for, and offered now. */
export const isSplitView = (wanted: boolean, offer: SplitViewOffer): boolean =>
  wanted && offer === 'available';
