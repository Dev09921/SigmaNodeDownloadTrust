# Is Sigma Node Bandwidth Sharing Safe for Your Privacy?

Sigma Node · 2027-01-01 · Discovery · Privacy, Guide

Sigma Node does not use the computing power of users' devices, execute tasks on users' machines, or access any local user activity.

![Is Sigma Node Bandwidth Sharing Safe for Your Privacy?](images/cover.webp)

## Is Sigma Node Bandwidth Sharing Safe for Your Privacy?

## A Guide to Privacy and Legal Compliance

This article examines Sigma Node's data security from four perspectives: its technical architecture, visibility boundaries, nature of the data collected, and compliance framework.

## I. First, Understand One Fundamental Point: What Is Shared Is Your Network Egress, Not Your Computer

Sigma Node does not use the computing power of users' devices, execute tasks on users' machines, or access any local user activity. It does just one thing: **it routes a portion of internet requests through the user's IP address.**

Data collection takes place in the background and is completely independent of the browser tabs users have open or the applications they are currently using. Users can continue working, watching videos, or playing games as usual, while data collection runs through a separate network channel.

This is the fundamental principle for understanding all the privacy and security considerations: what is shared is the network egress, not the user's device itself.

## II. What Happens Technically: Routing Traffic Without Reading Its Content

When a data collection task is assigned to a node, the data flow follows this path:

**Scheduling System → Node → Target Website → Node → Scheduling System**

The key factor here is encryption. The vast majority of target websites currently use HTTPS, which establishes an encrypted connection between the target website's server and the requesting party.

The node sits in the middle and acts as a **TCP relay**. It forwards bytes to the destination and returns them, but it does not possess the encryption keys required to decrypt the traffic.

This is similar to a parcel distribution center: the package passes through its facilities, but its seal is never broken.

This leads to a clear conclusion: **the node does not access webpage content and therefore cannot access personal information contained within that content.**

Users' browsing histories, account passwords, private conversations, and local files are not part of this data flow and cannot be collected through it.

One point should nevertheless be clarified: because of the SNI field in the TLS handshake and DNS queries, the node may be able to identify which domain is being accessed. However, it cannot determine which specific webpage is being visited or what that page contains.

Domain-level visibility and content-level invisibility are two different things.

## III. What Is Visible and What Is Not: A Clear Boundary

| **Visible to the Node**                  | **Not Visible to the Node**           |
| ---------------------------------------- | ------------------------------------- |
| Target domain (SNI / DNS)                | Webpage text and images               |
| Target server IP address                 | The user's personal browsing history  |
| Traffic volume and connection duration   | Local files and disk data             |
| Connection timing and concurrency levels | Accounts, passwords, and cookies      |
| The node's own public egress IP address  | Keyboard input and clipboard contents |

The right-hand column represents information that the node has no access to, while the left-hand column contains information that is inherently exposed as part of network routing.

One point deserves particular emphasis: **the egress IP address is the only user-side network identifier exposed externally through this process.**

Target websites see the node's IP address rather than the user's personal identity. An IP address does not inherently contain a person's name, phone number, or government identification details. Furthermore, residential broadband connections are commonly assigned dynamically and may be shared by multiple people, which limits the extent to which an IP address can identify a specific individual.

## IV. 100% of Collected Data Comes from the Public Internet

Sigma Node does not collect content that requires users to log in for access, nor does it access users' private data. All collected pages are publicly accessible webpages that anyone can view simply by entering their URLs into a browser.

This determines the nature of the data being collected: it is not information extracted from users, but information retrieved from the publicly accessible internet.

Users contribute the network pathway, not the content itself.

Therefore, even when the volume of data collection is substantial, this does not mean that users' personal information is being taken and used to train AI models.

An exception could occur if a user's personal webpage is publicly accessible and happens to fall within the scope of a collection task. However, this is unrelated to whether that individual participates in bandwidth sharing.

## V. How Sigma Node Differs from Other Solutions

**Compared with VPN services:**

A VPN redirects a user's internet traffic through the VPN provider's servers. In principle, the VPN provider may be able to observe all traffic passing through its infrastructure, depending on the encryption and implementation.

Sigma Node's nodes only handle designated data collection traffic. The user's own internet traffic continues to travel through their original network connection. The two traffic flows remain separate.

**Compared with DePIN projects that install clients and utilize computing power:**

Such projects may require models or containers to run directly on users' machines, involving local computing resources and the device's operating environment.

Sigma Node's nodes are closer to lightweight network relays, with a smaller device-level attack surface.

**Compared with centralized residential proxy providers:**

Traditional proxy providers often operate node software with broader permissions, while users may have limited visibility into how their network resources are being used.

Sigma Node provides visibility into bandwidth consumption and point accumulation through its participation interface, and users can stop sharing at any time.

## VI. Compliance and Regulatory Considerations

Public accessibility does not mean that data can be collected without limits.

Compliance is governed at four levels:

**1. Traffic Frequency and Concurrency**

Strict concurrency limits are imposed on individual nodes to prevent a single residential broadband connection from being used as though it were hundreds of separate connections.

This helps avoid triggering security controls and rate limits on target websites while also minimizing the impact on users' normal internet experience.

**2. Website Access Rules**

The scheduling system follows target websites' robots.txt protocols and applicable access-frequency policies.

Websites with particularly restrictive anti-scraping measures are assigned lower collection priority, and alternative network egress points may be used when necessary.

**3. Geographic and Data Localization Controls**

Data storage locations and network egress regions can be configured to accommodate cross-border data transfer requirements.

Provenance records for collected data include timestamps and source access paths, making retrospective auditing and traceability possible.

**4. User-Side Controls**

Bandwidth consumption and the purpose of network sharing are disclosed when users join.

The system supports one-click suspension and withdrawal at any time. Once a user exits the network, their node will no longer receive tasks.

## Conclusion

The fundamental nature of bandwidth sharing is the provision of access to a network pathway, not the surrender of one's device or personal identity.

From a technical perspective, encryption turns the node into a blind intermediary that forwards traffic without accessing its content.

From a governance perspective, concurrency restrictions and the use of publicly accessible data help minimize the scope of exposure.

From a user-control perspective, the ability to exit the network with a single click ensures that users retain ultimate control over their participation.
