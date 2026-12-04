<script setup lang="ts">
import type { AnalyticsReport } from '../shared/analytics'

/**
 * Visits on the dashboard (decision 0012 point 22): the site's page views and visitors over the last 7, 30 or 90 days (the
 * module's setting `days`, 30 when missing), the views per day, and the way to the full report.
 */
const props = defineProps<{ settings: Record<string, unknown> }>()
const { t, locale } = useI18n()
const number = (value: number) => new Intl.NumberFormat(locale.value).format(value)
const dayLabel = (day: string) => new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))

const days = computed(() => {
  const chosen = Number(props.settings?.days)
  return [7, 30, 90].includes(chosen) ? chosen : 30
})

const { data: report, status, error, refresh } = await useFetch<AnalyticsReport>('/api/packages/analytics/report', {
  query: computed(() => ({ days: days.value }))
})
</script>

<template>
  <div class="flex flex-1 flex-col gap-3 text-sm" data-testid="analytics-visits-widget">
    <p class="text-xs text-muted">
      {{ t('analytics.days', { count: days }) }}
    </p>
    <ListError v-if="error" :error="error" @retry="refresh()" />
    <USkeleton v-else-if="status === 'pending' || !report" class="h-12 w-full" />
    <p v-else-if="report.totals.views === 0" class="text-muted">
      {{ t('analytics.empty') }}
    </p>
    <dl v-else class="flex flex-wrap gap-x-8 gap-y-2">
      <div class="flex flex-col-reverse">
        <dt class="text-muted">
          {{ t('analytics.views') }}
        </dt>
        <dd class="text-3xl font-semibold text-highlighted tabular-nums">
          {{ number(report.totals.views) }}
        </dd>
      </div>
      <div class="flex flex-col-reverse">
        <dt class="text-muted">
          {{ t('analytics.visitors') }}
        </dt>
        <dd class="text-3xl font-semibold text-highlighted tabular-nums">
          {{ number(report.totals.visitors) }}
        </dd>
      </div>
    </dl>
    <!-- The admin's BarChart (decision 0012 point 16), small and without its table: the full report has that. -->
    <BarChart
      v-if="report && report.totals.views > 0"
      :items="report.daily.map(row => ({ key: row.day, label: dayLabel(row.day), value: row.views, more: { visitors: row.visitors } }))"
      :caption="t('analytics.dailyTable.caption')"
      :label-header="t('analytics.dailyTable.day')"
      :value-header="t('analytics.views')"
      :columns="[{ key: 'visitors', label: t('analytics.visitors') }]"
      :table="false"
      size="sm"
    />
    <div class="mt-auto">
      <UButton
        size="sm"
        color="primary"
        variant="link"
        trailing-icon="i-lucide-arrow-right"
        class="px-0"
        to="/modules/analytics/analytics"
        :label="t('analytics.widgets.visitsOpen')"
      />
    </div>
  </div>
</template>
