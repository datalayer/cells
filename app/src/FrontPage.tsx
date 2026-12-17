/*
 * Copyright (c) 2022-2026 Datalayer, Inc.
 *
 * MIT License
 */

/**
 * The front page of `cells serve`: what the application is, then the
 * workbooks, laid out as the Decks and Docs front pages are.
 */

import { SvgCellArtifact } from '@datalayer/design';
import { startWorkbook, openWorkbook, useWorkbooksState } from '@datalayer/cells/plugin';
import { Box, Card, useColorPalette } from '@datalayer/primer-addons';
import { PlusIcon, TableIcon } from '@primer/octicons-react';
import { Button, Flash, Heading, Text } from '@primer/react';
import type { ReactNode } from 'react';

/** The measure the front page is set against, as on datalayer.design. */
const FRONT_PAGE_WIDTH = 1200;

const LABEL = {
  fontFamily: 'mono',
  fontSize: '11px',
  fontWeight: 'bold',
  letterSpacing: '0.16em',
  textTransform: 'uppercase',
  color: 'accent.fg',
} as const;

/** The small label that names a band, after a rule so it is not a stray line. */
function Eyebrow({ children }: { children: ReactNode }) {
  return (
    <Box display="flex" alignItems="center" gap={2} mb={3}>
      <Box width={24} height="1px" bg="accent.fg" opacity={0.5} />
      <Text sx={LABEL}>{children}</Text>
    </Box>
  );
}

/** What Cells is, over its artwork: the hero card of the front page. */
function Hero() {
  const palette = useColorPalette();
  return (
    <Card variant="subtle" border shadow="none" position="relative" overflow="hidden">
      {/* Decorative: the copy says what the drawing shows. */}
      <Box
        aria-hidden="true"
        position="absolute"
        top={0}
        bottom={0}
        right={0}
        left={[0, 0, '40%']}
        display="flex"
        alignItems="center"
        justifyContent="center"
        opacity={0.9}
        sx={{ '& svg': { maxHeight: '100% !important' } }}
      >
        <SvgCellArtifact />
      </Box>
      {/* The wash under the words, the artwork left alone above them. */}
      <Box
        position="absolute"
        inset={0}
        background={`linear-gradient(to top, ${palette.bg} 6%, ${palette.bg}D9 34%, ${palette.bg}00 78%)`}
      />
      <Box
        position="relative"
        p={[4, 5]}
        minHeight={[340, 420, 460]}
        display="flex"
        flexDirection="column"
        justifyContent="flex-end"
      >
        <Text sx={{ ...LABEL, mb: 3 }}>Datalayer Cells</Text>
        <Text
          as="h1"
          sx={{
            fontSize: [5, 6, 7],
            lineHeight: 1.05,
            letterSpacing: '-0.03em',
            mt: 0,
            mb: 3,
            maxWidth: 880,
            color: 'fg.default',
          }}
        >
          Spreadsheets,
          <br />
          kept as data
        </Text>
        <Text
          as="p"
          sx={{ fontSize: [2, 3], lineHeight: 1.55, maxWidth: 720, color: 'fg.muted', m: 0 }}
        >
          Every workbook is a document — sheets, cells, formulas and charts — so it can be
          versioned, generated, reviewed and recomputed like any other piece of data.
        </Text>
      </Box>
    </Card>
  );
}

/** The workbooks, each a card that opens it. */
function WorkbookCards() {
  const { workbooks } = useWorkbooksState();
  if (workbooks.length === 0)
    return (
      <Text as="p" sx={{ color: 'fg.muted', m: 0 }}>
        No workbooks yet; start a new one.
      </Text>
    );
  return (
    <Box display="grid" gridTemplateColumns={['1fr', 'repeat(2, 1fr)', 'repeat(3, 1fr)']} gap={3}>
      {workbooks.map(({ id, title }) => (
        <Card
          key={id}
          border
          shadow="none"
          variant="subtle"
          interactive
          flexDirection="row"
          alignItems="center"
          gap={2}
          p={3}
          position="relative"
        >
          <Box sx={{ color: 'accent.fg', display: 'flex' }}>
            <TableIcon size={16} />
          </Box>
          {/* The whole card opens the workbook: the button's ::after covers it. */}
          <Box
            as="button"
            type="button"
            onClick={() => openWorkbook(id)}
            sx={{
              all: 'unset',
              cursor: 'pointer',
              fontWeight: 'bold',
              minWidth: 0,
              overflowWrap: 'anywhere',
              '&::after': { content: '""', position: 'absolute', inset: 0 },
              '&:focus-visible::after': {
                outline: '2px solid',
                outlineColor: 'accent.fg',
                borderRadius: 'inherit',
              },
            }}
          >
            {title}
          </Box>
        </Card>
      ))}
    </Box>
  );
}

/** The page shown while no workbook is open. */
export function FrontPage() {
  const { error, loading } = useWorkbooksState();
  return (
    <Box maxWidth={FRONT_PAGE_WIDTH} mx="auto">
      <Hero />
      <Box py={[4, 5]}>
        <Eyebrow>Your workbooks</Eyebrow>
        <Box
          display="flex"
          alignItems="center"
          justifyContent="space-between"
          flexWrap="wrap"
          gap={3}
          mb={3}
        >
          <Heading as="h2" sx={{ fontSize: 4, letterSpacing: '-0.02em', m: 0 }}>
            Workbooks
          </Heading>
          <Button
            variant="primary"
            leadingVisual={PlusIcon}
            disabled={loading}
            onClick={() => startWorkbook()}
          >
            New workbook
          </Button>
        </Box>
        {error && (
          <Flash variant="danger" sx={{ mb: 3 }}>
            {error}
          </Flash>
        )}
        <WorkbookCards />
      </Box>
    </Box>
  );
}
