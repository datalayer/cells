/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The Cells shell: the reactor shell plugin, the cells plugins, and the
 * plugins every Reactor host is better with — the manager, the palette, the
 * theme and the appearance menu. As the Decks and Docs shells are.
 *
 * Slots: `header` for the view selector and the appearance menu, `sidebar`
 * for the workbooks and the plugins manager, `main` for the open workbook,
 * `root` once, for the palette, the *New workbook* dialog and the agent's chat.
 *
 * The Cells agent is one of the plugins: a chat that works on the workbooks
 * through their own commands, once the person signs in to Datalayer. The
 * plugins manager switches it and every other plugin off and on. Signed in,
 * the spaces plugin lists their spaces in the sidebar, and a spreadsheet of
 * one opens here as a workbook, in its room on Datalayer
 * (`DATALAYER_WORKBOOK_ROOMS`): edited with whoever else has it open, there
 * or in the Datalayer editor. The agent lists and opens them too, through
 * the spaces plugin's tools.
 *
 * The address and the open workbook are kept in step: `/cells/<id>` opens
 * that workbook, and opening one puts its address in the bar.
 *
 * Signed in to Datalayer, the header offers "Split view" while a workbook is
 * open: the workbook beside itself, on a second connection to its room
 * (`SecondPane`), so one person sees what two collaborators see of each
 * other. The room is the server's for a workbook it keeps, the space's for
 * a workbook of a space. Off, nothing of it is mounted.
 */

import {
  PageAgentPlugin,
  type PageAgentMcpServer,
  type PageAgentSandbox,
} from '@datalayer/agent-runtimes/lib/agents/plugins/page-agent/index.js';
import type { CellsWorkbook } from '@datalayer/cells';
import { CellsChartsPlugin } from '@datalayer/cells/charts';
import {
  isSplitView,
  SplitView,
  SplitViewToggle,
  splitViewOffer,
  splitViewUser,
} from '@datalayer/cells/chrome';
import {
  CELLS_EXAMPLE_WORKBOOKS,
  cellsShellPlugins,
  closeWorkbook,
  getWorkbookExamples,
  openWorkbook,
  openWorkbookExample,
  useWorkbooksState,
  workbookRoom,
  workbookRoomUser,
  type WorkbooksSync,
} from '@datalayer/cells/plugin';
import { Box } from '@datalayer/primer-addons';
import {
  AppearancePlugin,
  ScrollbarPlugin,
  ThemePlugin,
} from '@datalayer/primer-addons/lib/reactor';
import { buildReactorFromPlugins, configurePlugin } from '@datalayer/reactor';
import { CommandsPlugin } from '@datalayer/reactor-commands';
import { PluginsManagerPlugin } from '@datalayer/reactor-manager';
import { ShellPlugin } from '@datalayer/reactor-shell';
import {
  datalayerSpaces,
  SpacesPlugin,
} from '@datalayer/agent-runtimes/lib/agents/plugins/spaces';
import { ReactorSlot, useReactor } from '@datalayer/reactor/react';
import { HomeIcon } from '@primer/octicons-react';
import { Button, Flash, Text } from '@primer/react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import starterWorkbook from '../../src/embed/starterWorkbook.json';
import { CELLS_AGENT } from './agent';
import { DATALAYER_WORKBOOK_ROOMS } from './datalayerRooms';
import { FrontPage } from './FrontPage';
import { SecondPane } from './SecondPane';

const CELLS_ROUTE = '/cells';

/** Whether somebody is signed in to Datalayer: the session of the spaces and of the agent. */
const signedInNow = (): boolean => datalayerSpaces.session().signedIn;

/** What the server was started with, as `main.tsx` read it from `/config`. */
export interface CellsHostConfig {
  /** The inference service the agent reaches the model at; core's own when unsaid. */
  readonly aiInferenceUrl?: string;
  /** The code sandbox `cells server` runs for the agent: a Jupyter kernel in the folder it started in. */
  readonly sandbox?: PageAgentSandbox;
  /** The MCP server `cells server` serves the agent at `/mcp`: the file tools of its folder. */
  readonly mcpServer?: PageAgentMcpServer;
  /** The workbooks' rooms `cells server` serves: their door, and who this page is in them. */
  readonly sync?: WorkbooksSync;
}

/**
 * What *New workbook* creates: the workbook `datalayer cells new` writes (six months, a profit by
 * formula, totals, a column chart). The CLI's `starter_workbook` writes this file; a test keeps it equal.
 */
const STARTER = starterWorkbook as unknown as CellsWorkbook;

const createReactor = (config: CellsHostConfig) =>
  buildReactorFromPlugins([
    configurePlugin(ShellPlugin, { defaultView: 'spreadsheets', allowNone: false }),
    ...cellsShellPlugins({
      backendUrl: window.location.origin,
      starter: STARTER,
      // What *New workbook* offers beside the starter.
      examples: CELLS_EXAMPLE_WORKBOOKS,
      // Above the plugins manager, as the decks and the documents are.
      listOrder: 0,
      // A workbook open in several windows is edited in all of them at once.
      ...(config.sync !== undefined ? { sync: config.sync } : {}),
      // The spreadsheets of the reader's Datalayer spaces, each in its room.
      spaces: DATALAYER_WORKBOOK_ROOMS,
    }),
    CellsChartsPlugin,
    configurePlugin(PageAgentPlugin, {
      agent: CELLS_AGENT,
      inferenceUrl: config.aiInferenceUrl,
      sandbox: config.sandbox,
      mcpServer: config.mcpServer,
    }),
    // The reader's Datalayer spaces, under the workbooks: a tree or a list of
    // what each holds, and a spreadsheet of a space opened here, in its
    // room, once they sign in (the same session as the agent's).
    SpacesPlugin,
    PluginsManagerPlugin,
    CommandsPlugin,
    ThemePlugin,
    // primer-addons' discreet scrollbar on everything that scrolls; the
    // plugins manager switches it off for the browser's own.
    ScrollbarPlugin,
    AppearancePlugin,
  ]);

/** The workbook id the address names, if any. */
const addressed = (): string | undefined => {
  const path = decodeURIComponent(window.location.pathname).replace(/\/+$/, '');
  return path.startsWith(`${CELLS_ROUTE}/`) ? path.slice(CELLS_ROUTE.length + 1) : undefined;
};

function useAddressBar(): void {
  const { workbooks, open } = useWorkbooksState();
  const resolved = useRef(false);
  useEffect(() => {
    const wanted = addressed();
    if (resolved.current || !wanted) return;
    // An example's address shows it again as itself, read-only.
    const example = getWorkbookExamples().find((e) => `example/${e.id}` === wanted);
    if (example !== undefined) {
      resolved.current = true;
      openWorkbookExample(example.id);
    } else if (workbooks.some((w) => w.id === wanted)) {
      resolved.current = true;
      openWorkbook(wanted);
    }
  }, [workbooks]);
  useEffect(() => {
    // `/` rather than `/cells` when nothing is open: that address is the API's.
    const next = open ? `${CELLS_ROUTE}/${open}` : '/';
    if (open || resolved.current) {
      if (window.location.pathname !== next)
        window.history.replaceState(window.history.state, '', next);
      resolved.current = true;
    }
  }, [open]);
}

const SAVING = {
  saved: 'Saved',
  edited: 'Edited',
  saving: 'Saving…',
  failed: 'Not saved',
} as const;

/** The open workbook's name, whether it is saved, and the ways out of it. */
function OpenWorkbook() {
  const { open, saving, example } = useWorkbooksState();
  if (open === null) return null;
  return (
    <>
      <Text sx={{ fontWeight: 'semibold' }}>{open}</Text>
      <Text role="status" sx={{ color: 'fg.muted', fontSize: 1 }}>
        {example !== undefined ? 'Read-only' : SAVING[saving ?? 'saved']}
      </Text>
      {/* An example is in the page only: the server has none to print. */}
      {example === undefined && (
        <Button as="a" size="small" href={`${CELLS_ROUTE}/${open}/print`} target="_blank">
          Print
        </Button>
      )}
      <Button size="small" leadingVisual={HomeIcon} onClick={() => closeWorkbook()}>
        Home
      </Button>
    </>
  );
}

/** The open workbook, filling the page (beside itself in a split view), or the front page while none is. */
function MainSlot({ split }: { split: boolean }) {
  const { open, error, workbooks } = useWorkbooksState();
  // Who the person is in the open workbook's room (the server's reader, or
  // who is signed in to Datalayer for a workbook of a space), on each side
  // of a split view: made once per workbook opened.
  const user = open !== null ? workbookRoomUser(open) : undefined;
  const people = useMemo(
    () => (user !== undefined ? { first: user, second: splitViewUser(user) } : undefined),
    [user],
  );
  if (open === null) return <FrontPage />;
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        height: ['80dvh', '80dvh', 'calc(100dvh - 49px - 32px)'],
      }}
    >
      {error && <Flash variant="danger">{error}</Flash>}
      <Box sx={{ flex: 1, minHeight: 0 }}>
        <SplitView
          split={split && user !== undefined}
          people={people}
          second={() =>
            user !== undefined ? (
              <SecondPane
                id={open}
                title={workbooks.find((w) => w.id === open)?.title ?? open}
                user={user}
              />
            ) : null
          }
        >
          <ReactorSlot slot="main" />
        </SplitView>
      </Box>
    </Box>
  );
}

export default function App({ config }: { config: CellsHostConfig }) {
  // Built once: the configuration is what the page was started with.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reactor = useMemo(() => createReactor(config), []);
  useReactor(reactor);
  useAddressBar();
  const { open } = useWorkbooksState();
  const page = open === null ? [3, 3, 4] : 3;
  // The split view: asked for with the header's toggle, and offered to who
  // is signed in to Datalayer (the session of the agent and the spaces)
  // while the open workbook is in a room: the server's, or its space's.
  // The store tells when the room's door answered: this is read again then.
  const [splitWanted, setSplitWanted] = useState(false);
  const signedIn = useSyncExternalStore(datalayerSpaces.subscribe, signedInNow);
  const offer = splitViewOffer({
    signedIn,
    open: open !== null,
    room: open !== null && workbookRoom(open).state === 'room',
  });
  const split = isSplitView(splitWanted, offer);
  return (
    <>
      <ReactorSlot slot="root" />
      <Box
        as="header"
        sx={{
          display: 'flex',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 3,
          px: 3,
          py: 2,
          borderBottom: '1px solid',
          borderColor: 'border.default',
          bg: 'canvas.subtle',
        }}
      >
        <Box sx={{ fontWeight: 'bold' }}>Datalayer Cells</Box>
        <Box sx={{ flex: 1 }} />
        <SplitViewToggle
          offer={offer}
          checked={split}
          onChange={setSplitWanted}
          unavailable="This workbook is in no room: a workbook the server keeps, or a spreadsheet of your Datalayer spaces, is edited with others."
        />
        <OpenWorkbook />
        <ReactorSlot slot="header" />
      </Box>
      <Box
        sx={{
          display: 'flex',
          flexDirection: ['column', 'column', 'row'],
          alignItems: 'stretch',
          minHeight: ['auto', 'auto', 'calc(100dvh - 49px)'],
        }}
      >
        <Box
          as="aside"
          sx={{
            flex: ['0 0 auto', '0 0 auto', '0 0 280px'],
            minWidth: 0,
            borderRight: ['none', 'none', '1px solid'],
            borderBottom: ['1px solid', '1px solid', 'none'],
            borderColor: 'border.default',
            // Beside the page, the sidebar stays in view and scrolls on its own.
            position: ['static', 'static', 'sticky'],
            top: 0,
            alignSelf: ['stretch', 'stretch', 'flex-start'],
            height: ['auto', 'auto', '100dvh'],
            overflowY: ['visible', 'visible', 'auto'],
            overscrollBehavior: 'contain',
            px: 3,
            py: 3,
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
          }}
        >
          <ReactorSlot slot="sidebar" />
        </Box>
        <Box as="main" sx={{ flex: '1 1 auto', minWidth: 0, px: page, py: page }}>
          <MainSlot split={split} />
        </Box>
        {/* Where the agent's chat docks when "Sidebar panel" is picked in its
            header (agent-runtimes' PAGE_AGENT_SIDEBAR_ATTRIBUTE): empty, and
            so of no width, until then; the page makes room for it. */}
        <Box
          as="aside"
          data-page-agent-sidebar=""
          sx={{
            flex: '0 0 auto',
            display: 'flex',
            position: ['static', 'static', 'sticky'],
            top: 0,
            alignSelf: ['stretch', 'stretch', 'flex-start'],
            height: ['auto', 'auto', '100dvh'],
          }}
        />
      </Box>
    </>
  );
}
