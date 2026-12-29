import clickhouse from '@/lib/clickhouse';
import { EVENT_TYPE } from '@/lib/constants';
import { CLICKHOUSE, PRISMA, runQuery } from '@/lib/db';
import prisma from '@/lib/prisma';
import type { QueryFilters } from '@/lib/types';

export interface AttributionParameters {
  startDate: Date;
  endDate: Date;
  model: string;
  type: string;
  step: string;
}

export interface AttributionResult {
  referrer: { name: string; value: number }[];
  paidAds: { name: string; value: number }[];
  utm_source: { name: string; value: number }[];
  utm_medium: { name: string; value: number }[];
  utm_campaign: { name: string; value: number }[];
  utm_content: { name: string; value: number }[];
  utm_term: { name: string; value: number }[];
  total: { pageviews: number; visitors: number; visits: number };
}

export async function getAttribution(
  ...args: [websiteId: string, parameters: AttributionParameters, filters: QueryFilters]
): Promise<AttributionResult> {
  return runQuery({
    [PRISMA]: () => relationalQuery(...args),
    [CLICKHOUSE]: () => clickhouseQuery(...args),
  });
}

// Links inside our own site and transactional mail: they never take the credit from the campaign that brought the visitor.
// Keep in step with INTERNAL_SOURCES and INTERNAL_MEDIUMS in lib/utmParams.ts of the web.
const INTERNAL_UTM_SOURCES = [
  'cta',
  'registration_email',
  'ai-chatbot',
  'link',
  'registration',
  'email',
  'download_pdf_voucher_link',
];
const INTERNAL_UTM_MEDIUMS = ['lead-assistant', 'chat', 'button'];
const PAID_UTM_MEDIUMS = [
  'cpc',
  'ppc',
  'cpv',
  'cpm',
  'paid',
  'paid_social',
  'paidsocial',
  'paid-social',
  'display',
  'ads',
  'ad',
];

const toSqlList = (values: string[]) => values.map(value => `'${value}'`).join(', ');

// These click ids have no column of their own, only url_query keeps them
const hasParam = (...names: string[]) =>
  `coalesce(url_query, '') ~ '(^|&)(${names.join('|')})=[^&]'`;

const IS_PAID = `lower(coalesce(utm_medium, '')) in (${toSqlList(PAID_UTM_MEDIUMS)})`;

// Not our own domain, its subdomain or parent, nor the payment gateway the visitor returns from
const IS_FOREIGN_REFERRER = `we.referrer_domain != ''
          and we.referrer_domain != regexp_replace(we.hostname, '^www.', '')
          and we.referrer_domain not like '%.' || regexp_replace(we.hostname, '^www.', '')
          and regexp_replace(we.hostname, '^www.', '') not like '%.' || we.referrer_domain
          and we.referrer_domain !~ '(^|[.])comgate[.]'`;

const TOUCH_RANK = `case
            when lower(coalesce(we.utm_source, '')) in (${toSqlList(INTERNAL_UTM_SOURCES)})
              or lower(coalesce(we.utm_medium, '')) in (${toSqlList(INTERNAL_UTM_MEDIUMS)}) then 0
            when concat(we.utm_source, we.utm_medium, we.utm_campaign) != ''
              or concat(we.gclid, we.fbclid, we.msclkid, we.ttclid, we.li_fat_id, we.twclid) != ''
              or ${hasParam('gbraid', 'wbraid', 'gad_campaignid', 'sznclid', 'oppref')} then 2
            when ${IS_FOREIGN_REFERRER} then 1
            else 0
          end`;

async function relationalQuery(
  websiteId: string,
  parameters: AttributionParameters,
  filters: QueryFilters,
): Promise<AttributionResult> {
  const { model, type } = parameters;
  const { rawQuery, parseFilters } = prisma;
  const eventType = type === 'path' ? EVENT_TYPE.pageView : EVENT_TYPE.customEvent;
  const column = type === 'path' ? 'url_path' : 'event_name';
  const { filterQuery, joinSessionQuery, cohortQuery, queryParams } = parseFilters({
    ...filters,
    ...parameters,
    websiteId,
    eventType,
  });

  const eventQuery = `WITH events AS (
        select distinct
            website_event.session_id,
            max(website_event.created_at) max_dt
        from website_event
        ${cohortQuery}
        ${joinSessionQuery}
        where website_event.website_id = {{websiteId::uuid}}
          and website_event.created_at between {{startDate}} and {{endDate}}
          and website_event.${column} = {{step}}
          ${filterQuery}
        group by 1),`;

  // Last click: the last campaign touch wins, then the last foreign referrer, then any event. The converting event
  // counts too, a server-side conversion carries the campaign itself. Without the ranking the winner is nearly always
  // an internal page view, because that is what precedes a conversion.
  function getModelQuery(model: string) {
    const isFirstClick = model === 'first-click';

    return `\n
    model AS (select distinct on (e.session_id)
        e.session_id,
        we.event_id
    from events e
    join website_event we
    on we.session_id = e.session_id
    where we.website_id = {{websiteId::uuid}}
          and we.created_at between {{startDate}} and {{endDate}}
          ${isFirstClick ? '' : 'and we.created_at <= e.max_dt'}
    order by e.session_id,
          ${isFirstClick ? 'we.created_at' : `${TOUCH_RANK} desc, we.created_at desc`})`;
  }

  function getUTMQuery(utmColumn: string) {
    return `
    select
        coalesce(we.${utmColumn}, '') as "name",
        count(distinct we.session_id) as "value"
    from model m
    join website_event we
    on we.event_id = m.event_id
    where we.website_id = {{websiteId::uuid}}
          and we.created_at between {{startDate}} and {{endDate}}
          and we.${utmColumn} != ''
    group by 1
    order by 2 desc
    limit 20`;
  }

  const dimensions = [
    [
      'referrer',
      `
    select coalesce(we.referrer_domain, '') as "name",
        count(distinct we.session_id) value
    from model m
    join website_event we
    on we.event_id = m.event_id
    join session s
    on s.session_id = m.session_id
    where we.website_id = {{websiteId::uuid}}
          and we.created_at between {{startDate}} and {{endDate}}
          and ${IS_FOREIGN_REFERRER}
    group by 1
    order by 2 desc
    limit 20`,
    ],
    [
      'paidAds',
      `
    WITH results AS (
    select case
            when coalesce(gclid, '') != '' or ${hasParam('gbraid', 'wbraid', 'gad_campaignid')} then 'Google Ads'
            when coalesce(fbclid, '') != '' then 'Facebook / Meta'
            when coalesce(msclkid, '') != '' then 'Microsoft Ads'
            when ${hasParam('sznclid')}
              or (${IS_PAID} and lower(utm_source) in ('seznam', 'sklik')) then 'Sklik'
            when ${hasParam('oppref')} then 'ChatGPT Ads'
            when coalesce(ttclid, '') != '' then 'TikTok Ads'
            when coalesce(li_fat_id, '') != '' then 'LinkedIn Ads'
            when coalesce(twclid, '') != '' then 'Twitter Ads (X)'
            when ${IS_PAID} and lower(utm_source) in ('google', 'youtube') then 'Google Ads'
            when ${IS_PAID} and lower(utm_source) in ('meta', 'facebook', 'instagram', 'fb', 'ig') then 'Facebook / Meta'
            else ''
          end as "name",
        count(distinct we.session_id) as "value"
    from model m
    join website_event we
    on we.event_id = m.event_id
    where we.website_id = {{websiteId::uuid}}
          and we.created_at between {{startDate}} and {{endDate}}
    group by 1
    order by 2 desc
    limit 20)
    SELECT *
    FROM results
    WHERE name != ''`,
    ],
    ['utm_source', getUTMQuery('utm_source')],
    ['utm_medium', getUTMQuery('utm_medium')],
    ['utm_campaign', getUTMQuery('utm_campaign')],
    ['utm_content', getUTMQuery('utm_content')],
    ['utm_term', getUTMQuery('utm_term')],
  ] as const;

  const dimensionCtes = dimensions
    .map(([name, query]) => `
    ${name} AS (${query}
    )`)
    .join(',');
  const totalQuery = `
    select
        count(*) as "pageviews",
        count(distinct website_event.session_id) as "visitors",
        count(distinct website_event.visit_id) as "visits"
    from website_event
    ${joinSessionQuery}
    ${cohortQuery}
    where website_event.website_id = {{websiteId::uuid}}
        and website_event.created_at between {{startDate}} and {{endDate}}
        and website_event.${column} = {{step}}
        ${filterQuery}`;
  const jsonDimensions = dimensions
    .map(([name]) => `        '${name}', coalesce((select json_agg(dim_row order by dim_row.value desc) from ${name} dim_row), '[]'::json)`)
    .join(',\n');
  const query = `
    ${eventQuery}
    ${getModelQuery(model)},
    ${dimensionCtes},
    total AS (${totalQuery}
    )
    select json_build_object(
${jsonDimensions},
        'total', (select row_to_json(total_row) from total total_row)
    ) as result`;

  return rawQuery(query, queryParams).then(result => result?.[0]?.result);
}

async function clickhouseQuery(
  websiteId: string,
  parameters: AttributionParameters,
  filters: QueryFilters,
): Promise<AttributionResult> {
  const { model, type } = parameters;
  const { rawQuery, parseFilters } = clickhouse;
  const eventType = type === 'path' ? EVENT_TYPE.pageView : EVENT_TYPE.customEvent;
  const column = type === 'path' ? 'url_path' : 'event_name';
  const { filterQuery, cohortQuery, queryParams } = parseFilters({
    ...filters,
    ...parameters,
    websiteId,
    eventType,
  });

  function getUTMQuery(utmColumn: string) {
    return `
      select
          we.${utmColumn} name,
          uniqExact(we.session_id) value
      from model m
      join (
        select *
        from website_event
        where website_id = {websiteId:UUID}
          and created_at between {startDate:DateTime64} and {endDate:DateTime64}
      ) we
      on we.created_at = m.created_at
          and we.session_id = m.session_id
      where we.${utmColumn} != ''
      group by 1
      order by 2 desc
      limit 20
    `;
  }

  function getModelQuery(model: string) {
    if (model === 'first-click') {
      return `
        model AS (select e.session_id,
            min(we.created_at) created_at
        from events e
        join (
          select *
          from website_event
          where website_id = {websiteId:UUID}
            and created_at between {startDate:DateTime64} and {endDate:DateTime64}
        ) we
        on we.session_id = e.session_id
        group by e.session_id)
      `;
    }

    return `
      model AS (select e.session_id,
          max(we.created_at) created_at
      from events e
      join (
        select *
        from website_event
        where website_id = {websiteId:UUID}
          and created_at between {startDate:DateTime64} and {endDate:DateTime64}
      ) we
      on we.session_id = e.session_id
      where we.created_at < e.max_dt
      group by e.session_id)
      `;
  }

  const eventQuery = `WITH events AS (
        select distinct
            session_id,
            max(created_at) max_dt
        from website_event
        ${cohortQuery}
        where website_id = {websiteId:UUID}
          and created_at between {startDate:DateTime64} and {endDate:DateTime64}
          and ${column} = {step:String}
          ${filterQuery}
        group by 1),`;

  const referrerRes = await rawQuery<
    {
      name: string;
      value: number;
    }[]
  >(
    `
    ${eventQuery}
    ${getModelQuery(model)}
    select we.referrer_domain name,
        uniqExact(we.session_id) value
    from model m
    join (
      select *
      from website_event
      where website_id = {websiteId:UUID}
        and created_at between {startDate:DateTime64} and {endDate:DateTime64}
    ) we
    on we.created_at = m.created_at
        and we.session_id = m.session_id
    where we.referrer_domain != hostname
      and we.referrer_domain != ''
    group by 1
    order by 2 desc
    limit 20
    `,
    queryParams,
  );

  const paidAdsres = await rawQuery<
    {
      name: string;
      value: number;
    }[]
  >(
    `
    ${eventQuery}
    ${getModelQuery(model)}
    select multiIf(gclid != '', 'Google Ads',
                   fbclid != '', 'Facebook / Meta',
                   msclkid != '', 'Microsoft Ads',
                   ttclid != '', 'TikTok Ads',
                   li_fat_id != '', 'LinkedIn Ads',
                   twclid != '', 'Twitter Ads (X)','') name,
        uniqExact(we.session_id) value
    from model m
    join (
      select *
      from website_event
      where website_id = {websiteId:UUID}
        and created_at between {startDate:DateTime64} and {endDate:DateTime64}
    ) we
    on we.created_at = m.created_at
        and we.session_id = m.session_id
    where name != ''
    group by 1
    order by 2 desc
    limit 20
    `,
    queryParams,
  );

  const sourceRes = await rawQuery<
    {
      name: string;
      value: number;
    }[]
  >(
    `
    ${eventQuery}
    ${getModelQuery(model)}
    ${getUTMQuery('utm_source')}
    `,
    queryParams,
  );

  const mediumRes = await rawQuery<
    {
      name: string;
      value: number;
    }[]
  >(
    `
    ${eventQuery}
    ${getModelQuery(model)}
    ${getUTMQuery('utm_medium')}
    `,
    queryParams,
  );

  const campaignRes = await rawQuery<
    {
      name: string;
      value: number;
    }[]
  >(
    `
    ${eventQuery}
    ${getModelQuery(model)}
    ${getUTMQuery('utm_campaign')}
    `,
    queryParams,
  );

  const contentRes = await rawQuery<
    {
      name: string;
      value: number;
    }[]
  >(
    `
    ${eventQuery}
    ${getModelQuery(model)}
    ${getUTMQuery('utm_content')}
    `,
    queryParams,
  );

  const termRes = await rawQuery<
    {
      name: string;
      value: number;
    }[]
  >(
    `
    ${eventQuery}
    ${getModelQuery(model)}
    ${getUTMQuery('utm_term')}
    `,
    queryParams,
  );

  const totalRes = await rawQuery<{ pageviews: number; visitors: number; visits: number }>(
    `
    select 
        count(*) as "pageviews",
        uniqExact(session_id) as "visitors",
        uniqExact(visit_id) as "visits"
    from website_event
    ${cohortQuery}
    where website_id = {websiteId:UUID}
        and created_at between {startDate:DateTime64} and {endDate:DateTime64}
        and ${column} = {step:String}
        ${filterQuery}
    `,
    queryParams,
  ).then(result => result?.[0]);

  return {
    referrer: referrerRes,
    paidAds: paidAdsres,
    utm_source: sourceRes,
    utm_medium: mediumRes,
    utm_campaign: campaignRes,
    utm_content: contentRes,
    utm_term: termRes,
    total: totalRes,
  };
}
