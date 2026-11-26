import { bound, el, kw, show, style, t, themeButton, tree, when } from '@shadestack/plugin-website/sdk'

/*
 * The starter components this plugin gives the website editor (SHADE decision 0012; batch AN2): Counted button and
 * Counted link, a link that counts one of the admin's goals when it is clicked. The website plugin lists them on its
 * Components screen, while both plugins are on; an admin adds one to the library, where it is an ordinary component.
 *
 * They count through the element's `data-goal` attribute, not through an island's route call: this plugin's head part
 * (and the script other sites include) sends a beacon with the goal and the page's path when an element with
 * `data-goal`, or one inside it, is clicked. A beacon survives the page being left, needs no island, and knows the
 * page's path, which an island's binding can't read (`page` holds its languages only). The same attribute counts any
 * element the editor gives it, such as a button inside an interactive part. Their texts are keys in `locales/<language>.json`
 * (SHADE batch ES2): a language is one more file.
 */

// Each use names its own goal: one of the names on the Analytics screen's Goals card (`get-started`).
const goalProp = { type: 'text', translatable: false, required: true, label: t('starters.props.goal') }
const labelProp = { type: 'text', required: true, label: t('starters.props.label') }
const linkProp = { type: 'link', required: true, label: t('starters.props.link') }

/** A link that counts `props.goal` when clicked, its text `props.label`. */
const countedLink = (id: string) => el(id, 'a', [show(`${id}-text`, 'props.label')], { 'href': bound('props.link'), 'data-goal': bound('props.goal') })

export const STARTERS = [
  {
    name: 'analytics-counted-button',
    label: t('starters.countedButton.label'),
    description: t('starters.countedButton.description'),
    component: {
      tree: tree(when('analytics-counted-button-if', '!isEmpty(props.label)', [countedLink('analytics-counted-button')])),
      props: { label: labelProp, link: linkProp, goal: goalProp },
      defaults: { label: t('starters.countedButton.text'), link: { kind: 'url', url: '/' }, goal: 'get-started' }
    },
    local: {
      'analytics-counted-button': style({ ...themeButton(true), 'display': kw('inline-block'), 'text-decoration-line': kw('none') })
    }
  },
  {
    name: 'analytics-counted-link',
    label: t('starters.countedLink.label'),
    description: t('starters.countedLink.description'),
    component: {
      tree: tree(when('analytics-counted-link-if', '!isEmpty(props.label)', [countedLink('analytics-counted-link')])),
      props: { label: labelProp, link: linkProp, goal: goalProp },
      defaults: { label: t('starters.countedLink.text'), link: { kind: 'url', url: 'https://github.com' }, goal: 'github' }
    },
    local: {}
  }
]
