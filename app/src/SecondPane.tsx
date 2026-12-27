/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The second side of the split view: the open workbook once more, in a grid
 * of its own, on a connection of its own to the workbook's room.
 *
 * The room is the local server's for a workbook it keeps, and the
 * spreadsheet's room on Datalayer for a workbook of a space.
 *
 * Nothing is shared with the first side but the room's server: this side
 * has a model of its own, asks the door for itself (its own token), joins
 * the room for itself (its own Loro document, websocket and presence) and
 * is somebody else in it (`splitViewUser`: the same name, colour and
 * avatar). What is typed on one side reaches the other through the server.
 *
 * Its model starts empty and takes what the room holds. The door is asked
 * once the first side is in step with the room, so an empty room is seeded
 * by the workbook the page opened, never by this side's empty sheet.
 *
 * It is a view of the room and nothing more: it is not in the catalog, it
 * saves nothing (the first side's model does), and the agent's tools do not
 * work on it. In a room that only lets the person view, it is read-only as
 * the first side is, and says so.
 *
 * Mounted while the view is split, and only then: unmounted, its room is
 * closed and its presence withdrawn.
 */

import { CellsProvider, createCellsModel, Spreadsheet } from '@datalayer/cells';
import {
  CollaborationStatus,
  FormulaBar,
  SheetTabs,
  splitViewUser,
} from '@datalayer/cells/chrome';
import { joinWorkbookRoomAgain, workbookModel } from '@datalayer/cells/plugin';
import { Box } from '@datalayer/primer-addons';
import { useReactorPlatform } from '@datalayer/reactor/react';
import { Flash, Text } from '@primer/react';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

/** What a door's answer makes: what a `<Spreadsheet>` joins a room with. */
type RoomOptions = Awaited<ReturnType<typeof joinWorkbookRoomAgain>>;
/** Who a connection is in a room. */
type RoomUser = RoomOptions['user'];

export interface SecondPaneProps {
  /** The open workbook. */
  readonly id: string;
  readonly title: string;
  /** Who the person is in the workbook's room, on the first side. */
  readonly user: RoomUser;
}

export function SecondPane({ id, title, user }: SecondPaneProps) {
  const platform = useReactorPlatform();
  // The first side, followed until it holds what the room holds.
  const first = workbookModel(id, platform);
  const firstSynced = useSyncExternalStore(
    useCallback((notify: () => void) => first.subscribeCollaboration(() => notify()), [first]),
    () => first.collaboration?.synced === true,
  );
  // Once in step is enough: a connection the first side loses later is its own to find again.
  const [ready, setReady] = useState<string>();
  useEffect(() => {
    if (firstSynced) setReady(id);
  }, [firstSynced, id]);
  const model = useMemo(() => createCellsModel({ reactor: platform }), [platform, id]);
  const [room, setRoom] = useState<{ id: string; options?: RoomOptions; error?: string }>();
  useEffect(() => {
    if (ready !== id) return undefined;
    let current = true;
    // The door of the workbook's room (the server's, or its space's), asked
    // once for this connection, as the second connection of the person.
    joinWorkbookRoomAgain(id, splitViewUser(user)).then(
      (options) => {
        if (current) setRoom({ id, options });
      },
      (failure: unknown) => {
        if (current)
          setRoom({ id, error: failure instanceof Error ? failure.message : String(failure) });
      },
    );
    return () => {
      current = false;
    };
  }, [ready, id, user]);
  const here = room?.id === id ? room : undefined;
  return (
    <Box
      data-cells-second-pane={id}
      style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 320 }}
    >
      <CellsProvider model={model}>
        <Box style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 4 }}>
          <Text sx={{ fontSize: 1, color: 'fg.muted' }}>
            A second connection to this workbook&apos;s room.
          </Text>
          <CollaborationStatus />
        </Box>
        <FormulaBar />
        <Box style={{ flex: 1, minHeight: 240, position: 'relative' }}>
          {here?.error !== undefined ? (
            <Flash variant="danger" role="alert">
              This workbook&apos;s room could not be joined a second time: {here.error}
            </Flash>
          ) : here?.options !== undefined ? (
            <Spreadsheet
              key={id}
              model={model}
              aria-label={`${title}, second connection`}
              collaboration={here.options}
            />
          ) : (
            <p role="status">Opening the workbook&apos;s room a second time…</p>
          )}
        </Box>
        <SheetTabs />
      </CellsProvider>
    </Box>
  );
}

export default SecondPane;
