import { bound, el, kw, show, style, themeButton, tree, when } from '@shadestack/plugin-website/sdk'
import type { StarterWords } from '@shadestack/plugin-website/sdk'

/*
 * The starter components this plugin gives the website editor (SHADE decision 0009; batch AN2): Counted button and
 * Counted link, a link that counts one of the admin's goals when it is clicked. The website plugin lists them on its
 * Components screen, while both plugins are on; an admin adds one to the library, where it is an ordinary component.
 *
 * They count through the element's `data-goal` attribute, not through an island's route call: this plugin's head part
 * (and the script other sites include) sends a beacon with the goal and the page's path when an element with
 * `data-goal`, or one inside it, is clicked. A beacon survives the page being left, needs no island, and knows the
 * page's path, which an island's binding can't read (`page` holds its languages only). The same attribute counts any
 * element the editor gives it, such as a button inside an interactive part.
 */

const words = (en: string, nl: string): StarterWords => ({ en, nl })

// Each use names its own goal: one of the names on the Analytics screen's Goals card (`get-started`).
const goalProp = { type: 'text', translatable: false, required: true, label: words('Goal (its name on the Analytics screen)', 'Doel (de naam op het Analytics-scherm)') }
const labelProp = { type: 'text', required: true, label: words('Text', 'Tekst') }
const linkProp = { type: 'link', required: true, label: words('Link', 'Link') }

/** A link that counts `props.goal` when clicked, its text `props.label`. */
const countedLink = (id: string) => el(id, 'a', [show(`${id}-text`, 'props.label')], { 'href': bound('props.link'), 'data-goal': bound('props.goal') })

export const STARTERS = [
  {
    name: 'analytics-counted-button',
    label: words('Counted button', 'Getelde knop'),
    description: words(
      'A button-like link that counts a goal on the Analytics screen each time it is clicked, such as Get started.',
      'Een link in de vorm van een knop die bij elke klik een doel telt op het Analytics-scherm, zoals Aan de slag.'
    ),
    component: {
      tree: tree(when('analytics-counted-button-if', '!isEmpty(props.label)', [countedLink('analytics-counted-button')])),
      props: { label: labelProp, link: linkProp, goal: goalProp },
      defaults: { label: words('Get started', 'Aan de slag'), link: { kind: 'url', url: '/' }, goal: 'get-started' }
    },
    local: {
      'analytics-counted-button': style({ ...themeButton(true), 'display': kw('inline-block'), 'text-decoration-line': kw('none') })
    }
  },
  {
    name: 'analytics-counted-link',
    label: words('Counted link', 'Getelde link'),
    description: words(
      'A text link that counts a goal on the Analytics screen each time it is clicked, such as a link to GitHub.',
      'Een tekstlink die bij elke klik een doel telt op het Analytics-scherm, zoals een link naar GitHub.'
    ),
    component: {
      tree: tree(when('analytics-counted-link-if', '!isEmpty(props.label)', [countedLink('analytics-counted-link')])),
      props: { label: labelProp, link: linkProp, goal: goalProp },
      defaults: { label: words('GitHub', 'GitHub'), link: { kind: 'url', url: 'https://github.com' }, goal: 'github' }
    },
    local: {}
  }
]
