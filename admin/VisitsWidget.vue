<script setup lang="ts">
import type { AnalyticsReport } from '../shared/analytics'

/**
 * Visits on the dashboard (decision 0009 point 22): the site's page views and visitors over the last 7, 30 or 90 days (the
 * module's setting `days`, 30 when missing), and the way to the full report.
 */
const props = defineProps<{ settings: Record<string, unknown> }>()
const { t } = useI18n()

const days = computed(() => {
  const chosen = Number(props.settings?.days)
  return [7, 30, 90].includes(chosen) ? chosen : 30
})

const { data: report, status, error, refresh } = await useFetch<AnalyticsReport>('/api/plugins/analytics/report', {
  query: computed(() => ({ days: days.value }))
})
</script>

<template>
  <div class="flex flex-col gap-3 text-sm" data-testid="analytics-visits-widget">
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
        <dd class="text-3xl font-semibold text-highlighted">
          {{ report.totals.views }}
        </dd>
      </div>
      <div class="flex flex-col-reverse">
        <dt class="text-muted">
          {{ t('analytics.visitors') }}
        </dt>
        <dd class="text-3xl font-semibold text-highlighted">
          {{ report.totals.visitors }}
        </dd>
      </div>
    </dl>
    <div>
      <UButton
        size="sm"
        color="neutral"
        variant="ghost"
        to="/plugins/analytics/analytics"
        :label="t('analytics.widgets.visitsOpen')"
      />
    </div>
  </div>
</template>
