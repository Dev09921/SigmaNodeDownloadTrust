# PoCR Node Incentive Model

Sigma Node · 2027-01-01 · Discovery · Proof of Contribution & Reliability

PoCR (Proof of Contribution & Reliability)

![PoCR (Proof of Contribution & Reliability) Node Incentive Model](images/cover.webp)

## PoCR (Proof of Contribution & Reliability) Node Incentive Model

**Incentive Program Specification – Revised Version**

---

## 1. Model Overview

PoCR is designed to quantitatively evaluate each node's daily operating performance and calculate daily Points based on its performance rating and **effective service connection time**.

The model evaluates node performance across two primary dimensions:

- **Service Quality (Q):** Measures the quality and effectiveness of services delivered by a node.
- **Online Stability (U):** Measures the node's availability, connection stability, and recovery capability.

Daily Points are calculated according to the node's final PoCR rating and accumulated effective service connection time.

**Settlement Parameters:**

| Parameter          | Description                                                 |
| ------------------ | ----------------------------------------------------------- |
| Settlement Cycle   | Daily                                                       |
| Settlement Time    | 00:00 UTC, settling the previous calendar day's performance |
| PoCR Scoring Range | 0–100                                                       |
| Q Scoring Range    | 0–100                                                       |
| U Scoring Range    | 0–100                                                       |
| Reward Unit        | Points                                                      |

---

## 2. PoCR Scoring Model

### 2.1 Overall Scoring Formula

**PoCR = Q × 60% + U × 40%**

Where:

- **Q:** Normalized Service Quality Score (0–100).
- **U:** Normalized Online Stability Score (0–100).

The final PoCR score ranges from 0 to 100.

### 2.2 Scoring Structure

| Evaluation Dimension | Weight   | Maximum Score Contribution |
| -------------------- | -------- | -------------------------- |
| Service Quality (Q)  | 60%      | 60 points                  |
| Online Stability (U) | 40%      | 40 points                  |
| **Total**            | **100%** | **100 points**             |

Both Q and U are independently normalized to a 0–100 scale before being incorporated into the overall PoCR score.

---

## 3. Service Quality Score Q (60%)

### 3.1 Evaluation Metrics and Weights

The Service Quality Score consists of three evaluation metrics.

| Metric                              | Weight Within Overall PoCR |
| ----------------------------------- | -------------------------- |
| Average Latency                     | 25%                        |
| Throughput / Speed Achievement Rate | 25%                        |
| Request Success Rate                | 10%                        |
| **Total**                           | **60%**                    |

### 3.2 Metric Scoring Criteria

### A. Average Latency (ms)

| Average Latency     | Score |
| ------------------- | ----- |
| ≤50 ms              | 100   |
| >50 ms and ≤100 ms  | 90    |
| >100 ms and ≤200 ms | 75    |
| >200 ms and ≤400 ms | 50    |
| >400 ms             | 20    |

### B. Throughput Achievement Rate (Actual / Committed)

| Achievement Rate | Score |
| ---------------- | ----- |
| ≥100%            | 100   |
| ≥80% and <100%   | 85    |
| ≥60% and <80%    | 65    |
| ≥40% and <60%    | 45    |
| <40%             | 20    |

### C. Request Success Rate

| Success Rate    | Score |
| --------------- | ----- |
| ≥99.9%          | 100   |
| ≥99% and <99.9% | 90    |
| ≥95% and <99%   | 70    |
| ≥90% and <95%   | 50    |
| <90%            | 20    |

### 3.3 Q Calculation Formula (Normalized)

To ensure the Service Quality Score is calculated on a 0–100 scale, the weighted score must be divided by the total weight of its evaluation metrics.

**Q = (Latency Score × 0.25 + Throughput Score × 0.25 + Request Success Rate Score × 0.10) ÷ 0.60**

The resulting Q score ranges from 0 to 100.

---

## 4. Online Stability Score U (40%)

### 4.1 Evaluation Metrics and Weights

The Online Stability Score consists of three evaluation metrics.

| Metric                   | Weight Within Overall PoCR |
| ------------------------ | -------------------------- |
| Uptime                   | 25%                        |
| Number of Disconnections | 10%                        |
| Average Recovery Time    | 5%                         |
| **Total**                | **40%**                    |

### 4.2 Metric Scoring Criteria

### A. Uptime (24 Hours)

| Uptime          | Score |
| --------------- | ----- |
| ≥99.9%          | 100   |
| ≥99% and <99.9% | 90    |
| ≥95% and <99%   | 70    |
| ≥90% and <95%   | 50    |
| <90%            | 20    |

### B. Number of Disconnections (Per Day)

| Number of Disconnections | Score |
| ------------------------ | ----- |
| 0                        | 100   |
| 1                        | 85    |
| 2–3                      | 60    |
| 4–5                      | 40    |
| >5                       | 20    |

### C. Average Recovery Time

| Average Recovery Time     | Score |
| ------------------------- | ----- |
| ≤1 minute                 | 100   |
| >1 minute and ≤3 minutes  | 80    |
| >3 minutes and ≤5 minutes | 60    |
| >5 minutes                | 30    |

### 4.3 U Calculation Formula (Normalized)

To ensure the Online Stability Score is calculated on a 0–100 scale, the weighted score must be divided by the total weight of its evaluation metrics.

**U = (Uptime Score × 0.25 + Disconnection Count Score × 0.10 + Recovery Time Score × 0.05) ÷ 0.40**

The resulting U score ranges from 0 to 100.

---

## 5. Final PoCR Score Calculation

The normalized Q and U scores are incorporated into the final PoCR calculation.

**PoCR = Q × 0.60 + U × 0.40**

The complete formula can also be expressed directly as:

**PoCR =**

- Latency Score × 0.25

- - Throughput Score × 0.25

- - Request Success Rate Score × 0.10

- - Uptime Score × 0.25

- - Disconnection Count Score × 0.10

- - Recovery Time Score × 0.05

The six metric weights add up to exactly 100%, ensuring that the final PoCR score ranges from 0 to 100.

### Calculation Example

Assume a node achieves the following scores:

| Evaluation Metric        | Score | Weight |
| ------------------------ | ----- | ------ |
| Average Latency          | 90    | 25%    |
| Throughput               | 85    | 25%    |
| Request Success Rate     | 100   | 10%    |
| Uptime                   | 100   | 25%    |
| Number of Disconnections | 85    | 10%    |
| Average Recovery Time    | 80    | 5%     |

**Service Quality Score:**

Q = (90 × 0.25 + 85 × 0.25 + 100 × 0.10) ÷ 0.60

Q = 90.42

**Online Stability Score:**

U = (100 × 0.25 + 85 × 0.10 + 80 × 0.05) ÷ 0.40

U = 91.25

**Final PoCR Score:**

PoCR = 90.42 × 0.60 + 91.25 × 0.40

PoCR = **90.75**

The node receives an Excellent rating.

---

## 6. PoCR Rating Tiers

The final PoCR score determines the node's performance rating.

| PoCR Score | Rating    |
| ---------- | --------- |
| 80–100     | Excellent |
| 60–79.99   | Good      |
| 40–59.99   | Poor      |
| 0–39.99    | Very Poor |

The rating is used to determine the hourly Points reward rate.

---

## 7. Points Reward Mechanism (Hourly)

### 7.1 Hourly Points by Rating Tier

| PoCR Rating | Points per Hour of Effective Service |
| ----------- | ------------------------------------ |
| Excellent   | 15 Points                            |
| Good        | 10 Points                            |
| Poor        | 5 Points                             |
| Very Poor   | 0 Points                             |

### 7.2 Definition of an Effective Connection

A time period qualifies as an **Effective Connection** only when all of the following conditions are satisfied:

1. The node is online and operational.
2. The node has been assigned tasks by the Platform.
3. The request success rate is ≥95%.
4. Total disconnection time within the relevant hour does not exceed 5 minutes.

Only time periods meeting all four conditions qualify for Points calculation.

### 7.3 Hourly Time Calculation Rules

Actual service duration is converted into credited service time according to the following rules:

| Actual Service Duration     | Credited Service Duration |
| --------------------------- | ------------------------- |
| ≥50 minutes                 | 1 hour                    |
| ≥30 minutes and <50 minutes | 0.5 hour                  |
| <30 minutes                 | 0 hours                   |

---

## 8. Daily Points Calculation

Daily Points are calculated based on the total effective service duration and the node's final daily PoCR rating.

**Daily Points = Σ (Credited Effective Service Hours × Applicable Hourly Points)**

The following rules apply:

1. The final PoCR score determines the node's rating for the entire settlement day.
2. The applicable hourly Points rate is determined by this final daily rating.
3. The same rating is applied uniformly to all effective service hours accumulated during that day.
4. Only qualifying effective service time is included in the reward calculation.

**Example:**

If a node receives a final PoCR score of 85 (Excellent) and accumulates 20 credited effective service hours:

Daily Points = 20 × 15 = **300 Points**

---

## 9. Restrictions and Penalty Rules

The following restrictions apply to node participation and reward distribution:

**1. Low Performance**

If the final daily PoCR score is below 40:

- The node receives no Points for that settlement day.
- All effective service hours for that day generate zero rewards.

**2. Consecutive Low Performance**

If the node records a PoCR score below 40 for three consecutive calendar days:

- The node will be suspended or frozen for 24 hours.
- The node cannot receive new tasks during the suspension period.

**3. Abnormal or Fraudulent Activities**

If abnormal behavior is detected, including but not limited to:

- Artificially generating or manipulating connection activity.
- Falsifying bandwidth or performance reports.
- Submitting fabricated task results.
- Manipulating network traffic or task completion records.

The Platform may:

- Reset all Points earned during the affected day to zero.
- Record a violation against the node.
- Suspend or permanently disable the node, depending on the severity of the violation.

---

## 10. Technical Implementation Recommendations

To ensure the accuracy, fairness, and auditability of the PoCR incentive mechanism, the following implementation standards are recommended:

**1. Data Collection Frequency**

All raw performance metrics should be collected at one-minute or five-minute intervals.

**2. Transparent Scoring**

All PoCR calculations and Points distributions should be reproducible, traceable, and auditable.

**3. Independent Data Storage**

PoCR scores and Points calculation results should be stored separately to avoid unnecessary recalculation of historical data.

**4. Historical Records**

The system should preserve historical node performance records, including:

- Daily Q scores.
- Daily U scores.
- Final PoCR scores.
- Performance ratings.
- Effective service hours.
- Daily Points issued.
- Violation and suspension records.

**5. Settlement Consistency**

All nodes should follow the same UTC-based settlement schedule and scoring rules to ensure consistent and fair reward calculations.

---

## 11. Core Incentive Model Principles

The PoCR mechanism is designed around three fundamental principles:

**Contribution-Based Rewards:** Rewards are determined by actual network contributions rather than simply the amount of time a node remains online.

**Quality-Based Rewards:** Higher-quality nodes with better performance and reliability receive higher reward rates.

**Reliability-Based Incentives:** Nodes are encouraged to maintain stable connectivity and consistently deliver qualified services.

Through this mechanism, Sigma Node aims to build a sustainable node incentive framework that connects network performance, service quality, and ecosystem rewards.
