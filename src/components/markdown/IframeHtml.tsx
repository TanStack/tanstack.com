import * as React from 'react'
import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5'
import { ConsentVideoEmbed, getVideoEmbed } from './ConsentVideoEmbed'

function containsVideo(node: DefaultTreeAdapterTypes.ChildNode): boolean {
  if (!('tagName' in node)) return false
  if (node.tagName === 'iframe') {
    const src = node.attrs.find((attr) => attr.name === 'src')?.value
    return !!getVideoEmbed(src)
  }
  return node.childNodes.some(containsVideo)
}

function renderNode(
  node: DefaultTreeAdapterTypes.ChildNode,
  key: number,
): React.ReactNode {
  if ('value' in node) return node.value
  if (!('tagName' in node)) return null

  const props: Record<string, string> = Object.fromEntries(
    node.attrs.map(({ name, value }) => [name, value]),
  )
  if (node.tagName === 'iframe') {
    const { src, title, allow } = props
    const video = getVideoEmbed(src)
    if (video) {
      return (
        <ConsentVideoEmbed
          key={key}
          {...video}
          title={title?.trim() || `${video.provider} video`}
          iframeProps={{ src, allow, allowFullScreen: true, loading: 'lazy' }}
        />
      )
    }
  }

  const { class: className, style: _style, ...attributes } = props
  return React.createElement(
    node.tagName,
    { ...attributes, className, key },
    ...node.childNodes.map(renderNode),
  )
}

export default function IframeHtml({ html }: { html: string }) {
  const nodes = parseFragment(html).childNodes
  if (!nodes.some(containsVideo))
    return <div dangerouslySetInnerHTML={{ __html: html }} />
  return nodes.map(renderNode)
}
