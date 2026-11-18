<script setup lang="ts">
import type { AnalyticsReport, AnalyticsSite } from '../shared/analytics'

/**
 * Site analytics (decision 0018): page views and visitors per day, the most visited pages and the sites visitors
 * came from. Counted by SHADE itself, without cookies, so the site needs no cookie banner for it. Counting runs while
 * the plugin is on (Plugins; the site then rebuilds with its head part, decision 0018). Other sites can be counted
 * too (decision 0018): registered here with their address, they get a script tag; the picker shows one site at a time.
 * Built from the admin patterns (decision 0009 point 16): `PageHeader`, `StatCard`, `BarChart`, `RankList`,
 * `SectionLabel` and `CopyField`.
 */
const { t, locale } = useI18n()
const can = useCan()
const toast = useToast()
useSeoMeta({ title: () => t('analytics.title') })

const days = ref<7 | 30 | 90>(30)
/** `own` for SHADE's own site, else a registered site's id. */
const site = ref('own')
const { data: report, error, status, refresh } = await useFetch<AnalyticsReport>('/api/plugins/analytics/report', { query: computed(() => ({ days: days.value, ...(site.value === 'own' ? {} : { site: site.value }) })) })
const { data: sites, error: sitesError, refresh: refreshSites } = await useFetch<AnalyticsSite[]>('/api/plugins/analytics/sites', { default: () => [] })
const siteItems = computed(() => [{ label: t('analytics.sites.own'), value: 'own' }, ...sites.value.map(item => ({ label: item.name, value: item.id }))])

const adding = ref(false)
const newSite = reactive({ name: '', address: '' })
async function addSite() {
  try {
    const created = await $fetch<AnalyticsSite>('/api/plugins/analytics/sites', { method: 'POST', body: { ...newSite } })
    adding.value = false
    Object.assign(newSite, { name: '', address: '' })
    await refreshSites()
    toast.add({ title: t('analytics.sites.added', { name: created.name }), color: 'success' })
  } catch (error) {
    toast.add({ title: t('analytics.sites.addFailed'), description: apiErrorMessage(error), color: 'error' })
  }
}
const confirm = useConfirm()
async function removeSite(item: AnalyticsSite) {
  const ok = await confirm({ title: t('analytics.sites.removeTitle', { name: item.name }), description: t('analytics.sites.removeDescription'), confirmLabel: t('analytics.sites.delete'), danger: true })
  if (!ok) return
  try {
    await $fetch(`/api/plugins/analytics/sites/${item.id}`, { method: 'DELETE' })
    if (site.value === item.id) site.value = 'own'
    await refreshSites()
    toast.add({ title: t('analytics.sites.removed', { name: item.name }), color: 'success' })
  } catch (failure) {
    toast.add({ title: t('analytics.sites.removeFailed'), description: apiErrorMessage(failure), color: 'error' })
  }
}
// Countries and languages (AN5) by name in the admin's language; the code where the browser has no name for it.
const regionNames = computed(() => new Intl.DisplayNames([locale.value], { type: 'region' }))
const languageNames = computed(() => new Intl.DisplayNames([locale.value], { type: 'language' }))
const nameOf = (names: Intl.DisplayNames, code: string) => {
  if (!code) return t('analytics.breakdowns.unknown')
  if (code === '(other)') return code
  try {
    return names.of(code) ?? code
  } catch {
    return code
  }
}
// Goals (AN1): defined here, sent by the sites; the report holds every goal with its counts.
const addingGoal = ref(false)
const newGoal = ref('')
async function addGoal() {
  try {
    const created = await $fetch<{ name: string }>('/api/plugins/analytics/goals', { method: 'POST', body: { name: newGoal.value } })
    addingGoal.value = false
    newGoal.value = ''
    await refresh()
    toast.add({ title: t('analytics.goals.added', { name: created.name }), color: 'success' })
  } catch (failure) {
    toast.add({ title: t('analytics.goals.addFailed'), description: apiErrorMessage(failure), color: 'error' })
  }
}
async function removeGoal(name: string) {
  const ok = await confirm({ title: t('analytics.goals.removeTitle', { name }), description: t('analytics.goals.removeDescription'), confirmLabel: t('analytics.goals.delete'), danger: true })
  if (!ok) return
  try {
    await $fetch(`/api/plugins/analytics/goals/${encodeURIComponent(name)}`, { method: 'DELETE' })
    await refresh()
    toast.add({ title: t('analytics.goals.removed', { name }), color: 'success' })
  } catch (failure) {
    toast.add({ title: t('analytics.goals.removeFailed'), description: apiErrorMessage(failure), color: 'error' })
  }
}
/** A goal's days with a count, newest first: the days without one would only repeat zeros. */
const goalDays = (goal: AnalyticsReport['goals'][number]) =>
  report.value!.daily.map((row, index) => ({ day: row.day, count: goal.daily[index] ?? 0 })).filter(row => row.count > 0).reverse()

// The admin's names reach a package's script, not its template (shade-plugin build): through a binding here.
const dateTime = (value: string) => formatDate(value)
const number = (value: number) => new Intl.NumberFormat(locale.value).format(value)
const dayLabel = (day: string) => new Intl.DateTimeFormat(locale.value, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))
const periods = computed(() => [7, 30, 90].map(value => ({ label: t('analytics.days', { count: value }), value })))
const siteName = computed(() => report.value?.site?.name ?? t('analytics.sites.own'))
const perDay = computed(() => (report.value?.daily ?? []).map(row => ({ key: row.day, label: dayLabel(row.day), value: row.views, more: { visitors: row.visitors } })))
const campaigns = computed(() => (report.value?.campaigns ?? []).map(row => ({
  key: `${row.source}|${row.medium}|${row.campaign}`,
  label: row.campaign || t('analytics.campaigns.none'),
  detail: `${row.source || t('analytics.campaigns.none')} / ${row.medium || t('analytics.campaigns.none')}`,
  title: `${t('analytics.campaigns.source')}: ${row.source} / ${row.medium}`,
  value: row.views
})))
const deviceName = (device: string) => ['phone', 'tablet', 'desktop'].includes(device) ? t(`analytics.breakdowns.device.${device}`) : device
</script>

<template>
  <UDashboardPanel id="analytics">
    <template #header>
      <UDashboardNavbar :title="t('analytics.title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto flex w-full max-w-4xl flex-col gap-6">
        <PageHeader
          :title="siteName"
          :lead="report && !report.site ? t('analytics.intro') : undefined"
          :note="t('analytics.note')"
          note-icon="i-lucide-shield-check"
        >
          <template #actions>
            <USelect
              v-if="sites.length"
              v-model="site"
              :items="siteItems"
              value-key="value"
              :aria-label="t('analytics.sites.pick')"
              class="w-44"
            />
            <USelect
              v-model="days"
              :items="periods"
              value-key="value"
              :aria-label="t('analytics.period')"
              class="w-36"
            />
          </template>
        </PageHeader>
        <ListError v-if="error" :error="error" @retry="refresh()" />
        <ListLoading v-else-if="!report && status === 'pending'" />
        <template v-else-if="report">
          <StatRow :columns="2">
            <StatCard :label="t('analytics.views')" :value="report.totals.views" data-testid="analytics-views" />
            <StatCard
              :label="t('analytics.visitors')"
              :value="report.totals.visitors"
              :help="t('analytics.visitorsHelp')"
              data-testid="analytics-visitors"
            />
          </StatRow>

          <section class="flex flex-col gap-2">
            <SectionLabel as="h3">
              {{ t('analytics.perDay') }}
            </SectionLabel>
            <BarChart
              :items="perDay"
              :caption="t('analytics.dailyTable.caption')"
              :label-header="t('analytics.dailyTable.day')"
              :value-header="t('analytics.views')"
              :columns="[{ key: 'visitors', label: t('analytics.visitors') }]"
            />
          </section>

          <div class="grid gap-6 lg:grid-cols-2">
            <section class="flex min-w-0 flex-col gap-2">
              <SectionLabel as="h3">
                {{ t('analytics.pages') }}
              </SectionLabel>
              <RankList
                :items="report.pages.map(row => ({ key: row.path, label: row.path, value: row.views, detail: t('analytics.pageVisitors', { count: number(row.visitors) }) }))"
                mono
                :empty="t('analytics.empty')"
                data-testid="analytics-pages"
              />
            </section>
            <div class="flex min-w-0 flex-col gap-6">
              <section class="flex flex-col gap-2">
                <SectionLabel as="h3">
                  {{ t('analytics.referrers') }}
                </SectionLabel>
                <RankList :items="report.referrers.map(row => ({ key: row.host, label: row.host, value: row.views }))" :empty="t('analytics.noReferrers')" />
              </section>
              <!-- Campaigns (AN3): page views that arrived with utm parameters in their address. -->
              <section class="flex flex-col gap-2">
                <SectionLabel as="h3">
                  {{ t('analytics.campaigns.title') }}
                </SectionLabel>
                <RankList :items="campaigns" :empty="t('analytics.campaigns.empty')" data-testid="analytics-campaigns" />
              </section>
            </div>
          </div>

          <!-- Page paths (AN4): views reached from another page of the same site, by each view's own referrer. -->
          <section class="flex flex-col gap-2">
            <SectionLabel as="h3">
              {{ t('analytics.paths.title') }}
            </SectionLabel>
            <p class="text-sm text-muted">
              {{ t('analytics.paths.intro') }}
            </p>
            <div v-if="report.paths.length" class="overflow-x-auto">
              <table class="w-full table-fixed text-sm" data-testid="analytics-paths">
                <thead class="text-left text-muted">
                  <tr>
                    <th class="py-1 font-normal">
                      {{ t('analytics.paths.from') }}
                    </th>
                    <th class="py-1 font-normal">
                      {{ t('analytics.paths.to') }}
                    </th>
                    <th class="w-24 py-1 text-right font-normal">
                      {{ t('analytics.viewsShort') }}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="row in report.paths" :key="`${row.from}|${row.to}`" class="border-t border-default">
                    <td class="truncate py-1 font-mono" :title="row.from">
                      {{ row.from }}
                    </td>
                    <td class="truncate py-1 font-mono" :title="row.to">
                      {{ row.to }}
                    </td>
                    <td class="py-1 text-right">
                      {{ number(row.views) }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-else class="text-sm text-muted">
              {{ t('analytics.paths.empty') }}
            </p>
          </section>

          <!-- Devices, countries, languages and not-found pages (AN5): counts of one thing about each view, never joined. -->
          <div class="grid gap-6 lg:grid-cols-2">
            <section class="flex flex-col gap-2">
              <SectionLabel as="h3">
                {{ t('analytics.breakdowns.devices') }}
              </SectionLabel>
              <RankList
                :items="report.devices.map(row => ({ key: row.device, label: deviceName(row.device), value: row.views }))"
                :empty="t('analytics.breakdowns.empty')"
                data-testid="analytics-devices"
              />
            </section>
            <section class="flex flex-col gap-2">
              <SectionLabel as="h3">
                {{ t('analytics.breakdowns.countries') }}
              </SectionLabel>
              <RankList
                :items="report.countries.map(row => ({ key: row.country, label: nameOf(regionNames, row.country), title: row.country, value: row.views }))"
                :empty="report.countryData ? t('analytics.breakdowns.empty') : t('analytics.breakdowns.noCountryData')"
                data-testid="analytics-countries"
              />
              <!-- DB-IP's licence (CC BY 4.0) asks for this credit where its data is used. -->
              <p class="text-xs text-muted" data-testid="analytics-country-credit">
                {{ t('analytics.breakdowns.countryCredit') }}
                <a href="https://db-ip.com" target="_blank" rel="noopener" class="underline">IP Geolocation by DB-IP</a>
                <template v-if="report.countryData">
                  ({{ report.countryData }})
                </template>
              </p>
            </section>
            <section class="flex flex-col gap-2">
              <SectionLabel as="h3">
                {{ t('analytics.breakdowns.languages') }}
              </SectionLabel>
              <div v-if="report.languages.length" class="overflow-x-auto">
                <table class="w-full table-fixed text-sm" data-testid="analytics-languages">
                  <thead class="text-left text-muted">
                    <tr>
                      <th class="py-1 font-normal">
                        {{ t('analytics.breakdowns.pageLanguage') }}
                      </th>
                      <th class="py-1 font-normal">
                        {{ t('analytics.breakdowns.preferredLanguage') }}
                      </th>
                      <th class="w-24 py-1 text-right font-normal">
                        {{ t('analytics.viewsShort') }}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="row in report.languages" :key="`${row.page}>${row.preferred}`" class="border-t border-default">
                      <td class="truncate py-1" :title="row.page">
                        {{ nameOf(languageNames, row.page) }}
                      </td>
                      <td class="truncate py-1" :title="row.preferred">
                        {{ nameOf(languageNames, row.preferred) }}
                      </td>
                      <td class="py-1 text-right">
                        {{ number(row.views) }}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p v-else class="text-sm text-muted">
                {{ t('analytics.breakdowns.empty') }}
              </p>
            </section>
            <section class="flex flex-col gap-2">
              <SectionLabel as="h3">
                {{ t('analytics.breakdowns.notFound') }}
              </SectionLabel>
              <RankList
                :items="report.notFound.map(row => ({ key: row.path, label: row.path, value: row.views }))"
                mono
                :empty="t('analytics.breakdowns.noNotFound')"
                data-testid="analytics-not-found"
              />
            </section>
          </div>

          <!-- Goals (AN1): what visitors did on a page, by a name defined here; the site sends it. -->
          <UPageCard
            :title="t('analytics.goals.title')"
            :description="t('analytics.goals.intro')"
            variant="subtle"
            data-testid="analytics-goals"
          >
            <ul v-if="report.goals.length" class="flex flex-col">
              <li v-for="goal in report.goals" :key="goal.name" class="flex flex-col gap-1 border-t border-default py-2 first:border-0 first:pt-0">
                <div class="flex items-center gap-2 text-sm">
                  <span class="min-w-0 truncate font-mono" :title="goal.name">{{ goal.name }}</span>
                  <span class="ms-auto" :data-testid="`analytics-goal-${goal.name}`">{{ number(goal.count) }}</span>
                  <UButton
                    v-if="can('settings.update')"
                    color="neutral"
                    variant="ghost"
                    size="sm"
                    icon="i-lucide-trash-2"
                    :aria-label="t('analytics.goals.remove', { name: goal.name })"
                    :title="t('analytics.goals.remove', { name: goal.name })"
                    @click="removeGoal(goal.name)"
                  />
                </div>
                <details v-if="goal.count" class="text-sm">
                  <summary class="cursor-pointer text-muted">
                    {{ t('analytics.goals.details') }}
                  </summary>
                  <div class="mt-2 grid gap-4 sm:grid-cols-2">
                    <table class="w-full table-fixed text-sm">
                      <caption class="sr-only">
                        {{ t('analytics.goals.pagesCaption', { name: goal.name }) }}
                      </caption>
                      <thead class="text-left text-muted">
                        <tr>
                          <th scope="col" class="py-1 font-normal">
                            {{ t('analytics.page') }}
                          </th>
                          <th scope="col" class="w-20 py-1 text-right font-normal">
                            {{ t('analytics.goals.times') }}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr v-for="row in goal.pages" :key="row.path" class="border-t border-default">
                          <td class="truncate py-1 font-mono" :title="row.path">
                            {{ row.path }}
                          </td>
                          <td class="py-1 text-right">
                            {{ number(row.count) }}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                    <table class="w-full text-sm">
                      <caption class="sr-only">
                        {{ t('analytics.goals.daysCaption', { name: goal.name }) }}
                      </caption>
                      <thead class="text-left text-muted">
                        <tr>
                          <th scope="col" class="py-1 font-normal">
                            {{ t('analytics.dailyTable.day') }}
                          </th>
                          <th scope="col" class="w-20 py-1 text-right font-normal">
                            {{ t('analytics.goals.times') }}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr v-for="row in goalDays(goal)" :key="row.day" class="border-t border-default">
                          <th scope="row" class="py-1 text-left font-normal">
                            {{ dayLabel(row.day) }}
                          </th>
                          <td class="py-1 text-right">
                            {{ number(row.count) }}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </details>
              </li>
            </ul>
            <p v-else class="text-sm text-muted">
              {{ t('analytics.goals.none') }}
            </p>
            <form v-if="addingGoal" class="flex flex-col gap-3 sm:flex-row sm:items-end" @submit.prevent="addGoal">
              <UFormField :label="t('analytics.goals.name')" :help="t('analytics.goals.nameHelp')" name="goal" class="flex-1">
                <UInput v-model="newGoal" placeholder="get-started" class="w-full font-mono" />
              </UFormField>
              <div class="flex gap-2">
                <UButton color="neutral" variant="ghost" :label="t('analytics.sites.cancel')" @click="addingGoal = false" />
                <UButton type="submit" :label="t('analytics.sites.add')" />
              </div>
            </form>
            <UButton
              v-else-if="can('settings.update')"
              class="self-start"
              color="neutral"
              variant="outline"
              icon="i-lucide-plus"
              :label="t('analytics.goals.new')"
              @click="addingGoal = true"
            />
          </UPageCard>

          <!-- Other sites (decision 0018): counted with a script tag, only from their own address. -->
          <UPageCard
            :title="t('analytics.sites.title')"
            :description="t('analytics.sites.intro')"
            variant="subtle"
            data-testid="analytics-sites"
          >
            <!-- A failed load is not "no other sites": the list is unknown, so nothing to add to either. -->
            <ListError v-if="sitesError" :error="sitesError" @retry="refreshSites()" />
            <ul v-else-if="sites.length" class="flex flex-col gap-3">
              <li v-for="item in sites" :key="item.id" class="flex flex-col gap-1 border-t border-default pt-3 first:border-0 first:pt-0">
                <div class="flex items-center gap-2">
                  <span class="font-medium text-highlighted">{{ item.name }}</span>
                  <span class="text-xs text-muted">{{ item.origin }}</span>
                  <UButton
                    v-if="can('settings.update')"
                    class="ms-auto"
                    color="neutral"
                    variant="ghost"
                    size="sm"
                    icon="i-lucide-trash-2"
                    :aria-label="t('analytics.sites.remove', { name: item.name })"
                    :title="t('analytics.sites.remove', { name: item.name })"
                    @click="removeSite(item)"
                  />
                </div>
                <CopyField
                  :value="item.snippet"
                  :label="t('analytics.sites.snippet', { name: item.name })"
                  :failed-text="t('analytics.sites.copyFailed')"
                  :data-testid="`analytics-snippet-${item.id}`"
                />
                <p class="text-xs text-muted">
                  {{ item.lastHitAt ? t('analytics.sites.lastHit', { when: dateTime(item.lastHitAt) }) : t('analytics.sites.noHits') }}
                </p>
              </li>
            </ul>
            <form v-if="adding && !sitesError" class="flex flex-col gap-3 sm:flex-row sm:items-end" @submit.prevent="addSite">
              <UFormField :label="t('analytics.sites.name')" name="name" class="flex-1">
                <UInput v-model="newSite.name" class="w-full" />
              </UFormField>
              <UFormField :label="t('analytics.sites.address')" name="address" class="flex-1">
                <UInput v-model="newSite.address" placeholder="https://www.example.com" class="w-full" />
              </UFormField>
              <div class="flex gap-2">
                <UButton color="neutral" variant="ghost" :label="t('analytics.sites.cancel')" @click="adding = false" />
                <UButton type="submit" :label="t('analytics.sites.add')" />
              </div>
            </form>
            <UButton
              v-else-if="can('settings.update') && !sitesError"
              class="self-start"
              color="neutral"
              variant="outline"
              icon="i-lucide-plus"
              :label="t('analytics.sites.new')"
              @click="adding = true"
            />
          </UPageCard>
        </template>
      </div>
    </template>
  </UDashboardPanel>
</template>
