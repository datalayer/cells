/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

// @vitest-environment jsdom

/**
 * The split view: offered to who is signed in while a workbook in a room is
 * open; its second connection the same person under an id of its own; the
 * second side mounted while the view is split and only then, the first one
 * never made again; each side listing its own person before the others.
 */

import { act, useContext, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Primer's switch announces its state through a live region jsdom does not define: the
// switch is stood in for by a button that says the same (`aria-pressed`, `disabled`).
vi.mock('@primer/react', async (original) => {
  const { createElement } = await import('react');
  return {
    ...(await original<typeof import('@primer/react')>()),
    ToggleSwitch: (props: {
      checked?: boolean;
      disabled?: boolean;
      onClick?: () => void;
      'aria-labelledby'?: string;
    }) =>
      createElement('button', {
        type: 'button',
        'data-switch': '',
        'aria-pressed': String(props.checked === true),
        'aria-labelledby': props['aria-labelledby'],
        disabled: props.disabled,
        onClick: props.onClick,
      }),
  };
});
import { createCellsModel } from '../../core/index.js';
import { CellsProvider } from '../../react/hooks.js';
import {
  CollaborationSelfContext,
  CollaborationStatus,
  SPLIT_VIEW_ID_SUFFIX,
  SplitView,
  SplitViewToggle,
  isSplitView,
  splitViewOffer,
  splitViewUser,
  type SplitViewOffer,
} from '../index.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(() => {
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    onchange: null,
    dispatchEvent: () => false,
  })) as never;
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never;
});

const ADA = { id: 'local:ada', name: 'Ada Lovelace', color: '#8250df' };

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
});

describe('what the page offers', () => {
  it('nothing to who is not signed in, nor while no workbook is open', () => {
    expect(splitViewOffer({ signedIn: false, open: true, room: true })).toBe('hidden');
    expect(splitViewOffer({ signedIn: true, open: false, room: false })).toBe('hidden');
  });

  it('a toggle to who is signed in: switched only for a workbook in a room', () => {
    expect(splitViewOffer({ signedIn: true, open: true, room: true })).toBe('available');
    expect(splitViewOffer({ signedIn: true, open: true, room: false })).toBe('unavailable');
  });

  it('is split only while asked for and offered: signing out closes it', () => {
    expect(isSplitView(true, 'available')).toBe(true);
    expect(isSplitView(false, 'available')).toBe(false);
    expect(isSplitView(true, 'unavailable')).toBe(false);
    expect(isSplitView(true, 'hidden')).toBe(false);
  });
});

describe('the second connection', () => {
  it('is the same person under an id of its own', () => {
    const user = { ...ADA, avatarUrl: 'https://example.test/ada.png' };
    const second = splitViewUser(user);
    expect(second).toEqual({ ...user, id: `local:ada${SPLIT_VIEW_ID_SUFFIX}` });
    // The person given is not changed: the first connection keeps its id.
    expect(user.id).toBe('local:ada');
  });
});

describe('the toggle', () => {
  const show = (offer: SplitViewOffer, checked: boolean, onChange: (checked: boolean) => void) =>
    act(() =>
      root.render(
        <SplitViewToggle
          offer={offer}
          checked={checked}
          onChange={onChange}
          unavailable="In no room."
        />,
      ),
    );
  const toggle = () => host.querySelector('[data-switch]') as HTMLButtonElement | null;

  it('is not drawn when nothing is offered', () => {
    show('hidden', false, () => undefined);
    expect(host.textContent).toBe('');
  });

  it('is labelled "Split view" and asks for the other state', () => {
    const asked: boolean[] = [];
    show('available', false, (checked) => asked.push(checked));
    const labelled = toggle()!.getAttribute('aria-labelledby')!;
    expect(document.getElementById(labelled)!.textContent).toBe('Split view');
    expect(toggle()!.getAttribute('aria-pressed')).toBe('false');
    act(() => toggle()!.click());
    show('available', true, (checked) => asked.push(checked));
    expect(toggle()!.getAttribute('aria-pressed')).toBe('true');
    act(() => toggle()!.click());
    expect(asked).toEqual([true, false]);
  });

  it('cannot be switched for a workbook in no room, and says why', () => {
    const asked: boolean[] = [];
    show('unavailable', false, (checked) => asked.push(checked));
    act(() => toggle()!.click());
    expect(asked).toEqual([]);
    expect(host.querySelector('[data-split-view-toggle]')!.getAttribute('title')).toBe(
      'In no room.',
    );
  });
});

describe('the two sides', () => {
  let log: string[];
  let made: number;
  const people = { first: ADA, second: splitViewUser(ADA) };
  const Side = ({ name }: { name: string }) => {
    const self = useContext(CollaborationSelfContext);
    useEffect(() => {
      log.push(`${name} mounted`);
      return () => {
        log.push(`${name} unmounted`);
      };
    }, [name]);
    return <p data-side={name}>{self?.id ?? 'nobody'}</p>;
  };
  const show = (split: boolean) =>
    act(() =>
      root.render(
        <SplitView
          split={split}
          people={people}
          second={() => {
            made += 1;
            return <Side name="second" />;
          }}
        >
          <Side name="first" />
        </SplitView>,
      ),
    );
  beforeEach(() => {
    log = [];
    made = 0;
  });

  it('off, the second side is not made, and the first lists the others only', () => {
    show(false);
    expect(made).toBe(0);
    expect(log).toEqual(['first mounted']);
    expect(host.querySelector('[data-side="first"]')!.textContent).toBe('nobody');
  });

  it('on, two equal sides, each told who its own person is', () => {
    show(true);
    const grid = host.querySelector('[data-split-view="on"]') as HTMLElement;
    expect(grid.style.gridTemplateColumns).toBe('minmax(0, 1fr) minmax(0, 1fr)');
    expect([...host.querySelectorAll('[data-side]')].map((side) => side.textContent)).toEqual([
      'local:ada',
      `local:ada${SPLIT_VIEW_ID_SUFFIX}`,
    ]);
  });

  it('splitting and closing never makes the first side again, and closing unmounts the second', () => {
    show(false);
    const first = host.querySelector('[data-side="first"]');
    show(true);
    show(false);
    show(true);
    show(false);
    expect(host.querySelector('[data-side="first"]')).toBe(first);
    expect(log).toEqual([
      'first mounted',
      'second mounted',
      'second unmounted',
      'second mounted',
      'second unmounted',
    ]);
  });

  it('refuses to split without who the person is on each side', () => {
    expect(() =>
      act(() =>
        root.render(
          <SplitView split second={() => null}>
            <p />
          </SplitView>,
        ),
      ),
    ).toThrow(/people/);
  });
});

describe('the collaborators of a side', () => {
  const second = splitViewUser(ADA);
  const model = () => {
    const made = createCellsModel();
    made.setCollaboration({ status: 'connected', synced: true, readOnly: false });
    made.setRemotePresence([
      {
        id: 'peer-2',
        user: second,
        sheet: made.selection.sheet,
        zones: [{ top: 1, left: 1, bottom: 1, right: 1 }],
        active: { row: 1, col: 1 },
        focused: true,
        self: false,
      },
    ]);
    return made;
  };
  const listed = () =>
    [...host.querySelectorAll('[data-collaborator]')].map((item) =>
      item.getAttribute('data-collaborator'),
    );

  it('are the others only, outside a split view', () => {
    act(() =>
      root.render(
        <CellsProvider model={model()}>
          <CollaborationStatus />
        </CellsProvider>,
      ),
    );
    expect(listed()).toEqual([second.id]);
  });

  it('are two of one identity in a split view: the person of the side, and the other connection', () => {
    act(() =>
      root.render(
        <CellsProvider model={model()}>
          <CollaborationSelfContext.Provider value={ADA}>
            <CollaborationStatus />
          </CollaborationSelfContext.Provider>
        </CellsProvider>,
      ),
    );
    expect(listed()).toEqual([ADA.id, second.id]);
    const names = [...host.querySelectorAll('[data-collaborator]')].map((item) =>
      item.querySelector('button[aria-label]')!.getAttribute('aria-label'),
    );
    expect(names[0]).toBe('Ada Lovelace, This side');
    expect(names[1]).toMatch(/^Ada Lovelace, .+!B2$/);
  });
});
