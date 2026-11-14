<script setup lang="ts">
import type { AnalyticsReport } from '../shared/analytics'

/**
 * The page views per day as bars, oldest on the left, each with its figures on hover, and the first and last day under
 * them: the report's chart and the dashboard's Visits (dashboard polish, 2026-11-14). `height`: the bars' Tailwind height.
 */
const props = withDefaults(defineProps<{ daily: AnalyticsReport['daily'], days: number, height?: string }>(), { height: 'h-40' })
const { t, locale } = useI18n()

const number = (value: number) => new Intl.NumberFormat(locale.value).format(value)
const dayLabel = (day: string) => new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))
const highest = computed(() => Math.max(1, ...props.daily.map(row => row.views)))
</script>

<template>
  <div class="flex flex-col gap-1">
    <div class="flex items-end gap-px rounded-md border border-default p-2" :class="height" role="img" :aria-label="t('analytics.chart', { days })">
      <div
        v-for="row in daily"
        :key="row.day"
        class="flex-1 rounded-t-sm bg-primary/70"
        :style="{ height: `${Math.max(2, (row.views / highest) * 100)}%` }"
        :title="`${dayLabel(row.day)}: ${number(row.views)} ${t('analytics.viewsShort')}, ${number(row.visitors)} ${t('analytics.visitorsShort')}`"
      />
    </div>
    <div v-if="daily.length" class="flex justify-between text-xs text-muted">
      <span>{{ dayLabel(daily[0]!.day) }}</span>
      <span>{{ dayLabel(daily[daily.length - 1]!.day) }}</span>
    </div>
  </div>
</template>
