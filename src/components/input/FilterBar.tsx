import {
  Button,
  Dialog,
  Icon,
  Menu,
  MenuItem,
  MenuTrigger,
  Modal,
  Row,
  Text,
  Tooltip,
  TooltipTrigger,
} from '@umami/react-zen';
import { type Key, useState } from 'react';
import { SegmentEditForm } from '@/app/(main)/websites/[websiteId]/segments/SegmentEditForm';
import { ControlledDialog } from '@/components/common/ControlledDialog';
import {
  useFilters,
  useFormat,
  useMessages,
  useMobile,
  useNavigation,
  useWebsiteSegmentQuery,
} from '@/components/hooks';
import { Bookmark, ChevronDown, X } from '@/components/icons';
import {
  ALL_TAGS,
  type BotFilterMode,
  getBotFilterMode,
  getTagFilterValues,
  isTagFilterKey,
} from '@/lib/bot-filter';
import { BOT_TAG } from '@/lib/constants';
import {
  isSearchOperator,
  serializeSessionPropertyFilters,
  serializeUniversalEventPropertyFilters,
} from '@/lib/params';

export function FilterBar({ websiteId }: { websiteId?: string }) {
  const { t, labels } = useMessages();
  const { isMobile } = useMobile();
  const { formatValue } = useFormat();
  const { router, pathname, updateParams, replaceParams, query } = useNavigation();
  const { segment, cohort } = query;
  const { filters, eventPropertyFilters, sessionPropertyFilters, operatorLabels } = useFilters();
  const { data, isLoading } = useWebsiteSegmentQuery(websiteId, segment || cohort);
  const [showSaveSegment, setShowSaveSegment] = useState(false);
  const segmentTagValues = ((segment && data?.parameters?.filters) || [])
    .filter(({ name }) => name === 'tag')
    .map(({ operator, value }) => `${operator}.${value}`);
  const botFilterMode = getBotFilterMode([...getTagFilterValues(query), ...segmentTagValues]);
  // The bot filter item stands for the tag values that only switch bot traffic on or off.
  const visibleFilters =
    botFilterMode === 'custom' ? filters : filters.filter(({ name }) => !isTagFilterKey(name));
  const hasFilters =
    visibleFilters.length > 0 ||
    eventPropertyFilters.length > 0 ||
    sessionPropertyFilters.length > 0 ||
    !!segment ||
    !!cohort;
  // `tag=*` only switches the default off, it is not a filter worth saving in a segment.
  const segmentFilters = botFilterMode === 'all' ? visibleFilters : filters;
  const canSaveSegment =
    !!websiteId &&
    (segmentFilters.length > 0 || sessionPropertyFilters.length > 0) &&
    eventPropertyFilters.length === 0 &&
    !segment &&
    !cohort &&
    !pathname.includes('/share');

  const handleCloseFilter = (param: string) => {
    router.push(updateParams({ [param]: undefined }));
  };

  const handleResetFilter = () => {
    router.push(replaceParams());
  };

  const handleSessionPropertyFilterRemove = (index: number) => {
    const clearedSessionPropertyFilters = Object.fromEntries(
      Object.keys(query)
        .filter(key => /^spf\d+$/.test(key))
        .map(key => [key, undefined]),
    );
    const nextSessionPropertyFilters = sessionPropertyFilters.filter((_, i) => i !== index);

    router.push(
      updateParams({
        ...clearedSessionPropertyFilters,
        ...serializeSessionPropertyFilters(nextSessionPropertyFilters),
      }),
    );
  };

  const handleEventPropertyFilterRemove = (index: number) => {
    const clearedEventPropertyFilters = Object.fromEntries(
      Object.keys(query)
        .filter(key => /^epf\d+$/.test(key))
        .map(key => [key, undefined]),
    );
    const nextEventPropertyFilters = eventPropertyFilters.filter((_, i) => i !== index);

    router.push(
      updateParams({
        ...clearedEventPropertyFilters,
        ...serializeUniversalEventPropertyFilters(nextEventPropertyFilters),
      }),
    );
  };

  const handleBotFilterChange = (mode: BotFilterMode) => {
    const clearedTagFilters = Object.fromEntries(
      Object.keys(query)
        .filter(isTagFilterKey)
        .map(key => [key, undefined]),
    );
    const tag = { all: ALL_TAGS, only: BOT_TAG }[mode];

    router.push(updateParams({ ...clearedTagFilters, tag }));
  };

  const handleSegmentRemove = (type: string) => {
    router.push(updateParams({ [type]: undefined }));
  };

  if (!hasFilters && !websiteId) {
    return null;
  }

  return (
    <Row
      gap
      alignItems="center"
      justifyContent="space-between"
      padding="2"
      backgroundColor="surface-sunken"
      wrap="wrap"
    >
      <Row alignItems="center" gap="2" wrap="wrap" width={{ base: '100%', md: 'auto' }}>
        {websiteId && <BotFilterItem mode={botFilterMode} onChange={handleBotFilterChange} />}
        {segment && !isLoading && (
          <FilterItem
            name="segment"
            label={t(labels.segment)}
            value={data?.name || segment}
            operator={operatorLabels.eq}
            onRemove={() => handleSegmentRemove('segment')}
          />
        )}
        {cohort && !isLoading && (
          <FilterItem
            name="cohort"
            label={t(labels.cohort)}
            value={data?.name || cohort}
            operator={operatorLabels.eq}
            onRemove={() => handleSegmentRemove('cohort')}
          />
        )}
        {visibleFilters.map(filter => {
          const { name, type, label, operator, value } = filter;
          const paramValue = isSearchOperator(operator)
            ? value
            : String(value)
                .split(',')
                .map(v => formatValue(v, type || name))
                .join(', ');

          return (
            <FilterItem
              key={name}
              name={name}
              label={label}
              operator={operatorLabels[operator]}
              value={paramValue}
              onRemove={(name: string) => handleCloseFilter(name)}
            />
          );
        })}
        {eventPropertyFilters.map((filter, index) => (
          <FilterItem
            key={`epf${index}`}
            name={`epf${index}`}
            label={`${t(labels.eventProperties)}: ${filter.propertyName}`}
            operator={operatorLabels[filter.operator]}
            value={filter.value}
            onRemove={() => handleEventPropertyFilterRemove(index)}
          />
        ))}
        {sessionPropertyFilters.map((filter, index) => (
          <FilterItem
            key={`spf${index}`}
            name={`spf${index}`}
            label={`${t(labels.sessionData)}: ${filter.propertyName}`}
            operator={operatorLabels[filter.operator]}
            value={filter.value}
            onRemove={() => handleSessionPropertyFilterRemove(index)}
          />
        ))}
      </Row>
      <Row alignItems="center">
        {canSaveSegment && (
          <TooltipTrigger delay={0}>
            <Button
              variant="zero"
              aria-label={t(labels.saveSegment)}
              onPress={() => setShowSaveSegment(true)}
            >
              <Icon>
                <Bookmark />
              </Icon>
            </Button>
            <Tooltip>
              <Text>{t(labels.saveSegment)}</Text>
            </Tooltip>
          </TooltipTrigger>
        )}
        {/* Controlled rather than a DialogTrigger: TooltipTrigger does not forward the trigger's click handler. */}
        <ControlledDialog>
          <Modal
            placement={isMobile ? 'fullscreen' : 'center'}
            isOpen={showSaveSegment}
            onOpenChange={setShowSaveSegment}
          >
            <Dialog
              title={t(labels.segment)}
              style={{
                width: isMobile ? '100%' : '800px',
                height: isMobile ? '100%' : undefined,
                minHeight: 300,
                maxHeight: isMobile ? '100%' : 'calc(100dvh - 40px)',
                overflowY: 'auto',
                padding: '32px',
              }}
            >
              {({ close }) => {
                return (
                  <SegmentEditForm
                    websiteId={websiteId}
                    onClose={close}
                    filters={segmentFilters}
                    sessionPropertyFilters={sessionPropertyFilters}
                  />
                );
              }}
            </Dialog>
          </Modal>
        </ControlledDialog>
        {(hasFilters || botFilterMode !== 'hidden') && (
          <TooltipTrigger delay={0}>
            <Button variant="zero" onPress={handleResetFilter}>
              <Icon>
                <X />
              </Icon>
            </Button>
            <Tooltip>
              <Text>{t(labels.clearAll)}</Text>
            </Tooltip>
          </TooltipTrigger>
        )}
      </Row>
    </Row>
  );
}

const BotFilterItem = ({
  mode,
  onChange,
}: {
  mode: BotFilterMode;
  onChange: (mode: BotFilterMode) => void;
}) => {
  const { t, labels } = useMessages();
  const modeLabels: Record<BotFilterMode, string> = {
    hidden: t(labels.botsHidden),
    all: t(labels.botsIncluded),
    only: t(labels.botsOnly),
    custom: t(labels.botsByTag),
  };

  return (
    <MenuTrigger>
      <Button variant="outline" size="sm" data-test="bot-filter" data-mode={mode}>
        <Text weight="bold">{t(labels.bots)}</Text>
        <Text color="muted">{modeLabels[mode]}</Text>
        <Icon size="xs">
          <ChevronDown />
        </Icon>
      </Button>
      <Menu aria-label={t(labels.bots)} selectionMode="single" selectedKeys={new Set([mode])}>
        {(['hidden', 'all', 'only'] as const).map(id => (
          <MenuItem key={id} id={id} onAction={(key: Key) => onChange(key as BotFilterMode)}>
            {modeLabels[id]}
          </MenuItem>
        ))}
      </Menu>
    </MenuTrigger>
  );
};

const FilterItem = ({ name, label, operator, value, onRemove }) => {
  return (
    <Row
      border
      padding="2"
      color
      backgroundColor
      borderRadius
      alignItems="center"
      justifyContent="space-between"
      theme="dark"
    >
      <Row alignItems="center" gap="4">
        <Row
          alignItems="center"
          gap="2"
          style={{ maxWidth: 'min(500px, calc(100vw - 10rem))', minWidth: 0, overflow: 'hidden' }}
        >
          <Text color="primary" weight="bold">
            {label}
          </Text>
          <Text color="muted">{operator}</Text>
          <Text
            color="primary"
            weight="bold"
            style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
          >
            {value}
          </Text>
        </Row>
        <Icon onClick={() => onRemove(name)} size="xs" style={{ cursor: 'pointer' }}>
          <X />
        </Icon>
      </Row>
    </Row>
  );
};
