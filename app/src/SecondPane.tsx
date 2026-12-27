/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The second side of the split view: the open workbook once more, in a grid
 * of its own, on a connection of its own to the workbook's room.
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
 * work on it.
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
import {
  doorCollaboration,
  workbookModel,
  workbookRoomId,
  type WorkbooksSync,
} from '@datalayer/cells/plugin';
import { Box } from '@datalayer/primer-addons';
import { useReactorPlatform } from '@datalayer/reactor/react';
import { Flash, Text } from '@primer/react';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

/** What a door's answer makes: what a `<Spreadsheet>` joins a room with. */
type RoomOptions = Awaited<ReturnType<typeof doorCollaboration>>;

export interface SecondPaneProps {
  /** The open workbook. */
  readonly id: string;
  readonly title: string;
  /** The workbooks' rooms: their door, and who this page is in them. */
  readonly sync: WorkbooksSync;
}

export function SecondPane({ id, title, sync }: SecondPaneProps) {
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
    doorCollaboration(
      new URL(sync.door, window.location.origin).href,
      workbookRoomId(id),
      splitViewUser(sync.user),
      // As the first side: one token for the life of this connection.
      { renew: false },
    ).then(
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
  }, [ready, id, sync]);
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
