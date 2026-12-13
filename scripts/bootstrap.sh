#!/usr/bin/env bash
# One-time setup, run by the account owner in AWS CloudShell (free) from a clone of this repository:
#   bash scripts/bootstrap.sh
# 1. Checks that the account's always-free allowances have room for this project (they are shared
#    with anything already in the account), and stops if not.
# 2. Creates the Terraform state bucket and the role GitHub Actions deploys with (OIDC, no keys).
# 3. Prints the two values to add as GitHub repository secrets.
# Safe to run again: existing resources are kept and updated.
set -euo pipefail

REPO="MARKYangL/traffic-ask"
REGION="us-west-2"
ROLE="traffic-ask-deploy"
# what this project needs: 5 read + 5 write capacity units, 6 alarms, 1 budget
MAX_EXISTING_RCU=20 MAX_EXISTING_WCU=20 MAX_EXISTING_ALARMS=4 MAX_EXISTING_BUDGETS=1

say() { printf '%s\n' "$*"; }
stop() { printf 'STOP: %s\n' "$*" >&2; exit 1; }

account=$(aws sts get-caller-identity --output json | jq -r .Account)
say "Account $account"

# --- free allowances already in use (all regions: the allowances are per account) ---
rcu=0 wcu=0 alarms=0 ondemand=""
for region in $(aws ec2 describe-regions --output json | jq -r '.Regions[].RegionName'); do
  for table in $(aws dynamodb list-tables --region "$region" --output json | jq -r '.TableNames[]'); do
    t=$(aws dynamodb describe-table --region "$region" --table-name "$table" --output json)
    if [ "$(jq -r '.Table.BillingModeSummary.BillingMode // "PROVISIONED"' <<<"$t")" = "PAY_PER_REQUEST" ]; then
      ondemand="$ondemand $region/$table"
    else
      rcu=$((rcu + $(jq -r '.Table.ProvisionedThroughput.ReadCapacityUnits' <<<"$t")))
      wcu=$((wcu + $(jq -r '.Table.ProvisionedThroughput.WriteCapacityUnits' <<<"$t")))
    fi
  done
  alarms=$((alarms + $(aws cloudwatch describe-alarms --region "$region" --output json | jq '.MetricAlarms | length')))
done
budgets=$(aws budgets describe-budgets --account-id "$account" --output json | jq '(.Budgets // []) | length')
concurrency=$(aws lambda get-account-settings --region "$REGION" --output json | jq -r .AccountLimit.ConcurrentExecutions)

say "In use: DynamoDB ${rcu} read / ${wcu} write capacity units, ${alarms} CloudWatch alarms, ${budgets} budgets"
say "Lambda concurrency quota: ${concurrency} (this project limits itself in code; any quota works)"
[ -n "$ondemand" ] && say "Note: on-demand DynamoDB tables are billed per request and are not free:${ondemand}"
[ "$rcu" -le "$MAX_EXISTING_RCU" ] && [ "$wcu" -le "$MAX_EXISTING_WCU" ] ||
  stop "existing DynamoDB tables use ${rcu}/${wcu} of the 25/25 free capacity units; this project needs 5/5"
[ "$alarms" -le "$MAX_EXISTING_ALARMS" ] || stop "there are already ${alarms} CloudWatch alarms; 10 are free and this project needs 6"
[ "$budgets" -le "$MAX_EXISTING_BUDGETS" ] || stop "there are already ${budgets} budgets; 2 are free and this project needs 1"

# --- Terraform state bucket (a few kilobytes: well under a cent a month) ---
bucket="traffic-ask-tfstate-${account}"
if aws s3api head-bucket --bucket "$bucket" --region "$REGION" >/dev/null 2>&1; then
  say "State bucket $bucket exists"
else
  aws s3api create-bucket --bucket "$bucket" --region "$REGION" --create-bucket-configuration "LocationConstraint=$REGION" >/dev/null
  say "Created state bucket $bucket"
fi
aws s3api put-bucket-versioning --bucket "$bucket" --region "$REGION" --versioning-configuration Status=Enabled
aws s3api put-public-access-block --bucket "$bucket" --region "$REGION" \
  --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true

# --- GitHub OIDC provider and the deploy role ---
oidc="arn:aws:iam::${account}:oidc-provider/token.actions.githubusercontent.com"
if ! aws iam list-open-id-connect-providers --output json | jq -e --arg a "$oidc" '.OpenIDConnectProviderList[] | select(.Arn == $a)' >/dev/null; then
  aws iam create-open-id-connect-provider --url https://token.actions.githubusercontent.com --client-id-list sts.amazonaws.com >/dev/null
  say "Created the GitHub OIDC provider"
fi

trust=$(jq -nc --arg oidc "$oidc" --arg sub "repo:${REPO}:ref:refs/heads/main" '{
  Version: "2012-10-17",
  Statement: [{ Effect: "Allow", Principal: { Federated: $oidc }, Action: "sts:AssumeRoleWithWebIdentity",
    Condition: { StringEquals: { "token.actions.githubusercontent.com:aud": "sts.amazonaws.com", "token.actions.githubusercontent.com:sub": $sub } } }]
}')
# what Terraform manages, and nothing else: names start with traffic-ask. IAM is limited to the three
# service roles by name, so the deploy role can never change its own permissions.
policy=$(jq -nc --arg a "$account" --arg r "$REGION" --arg b "$bucket" '{
  Version: "2012-10-17",
  Statement: [
    { Effect: "Allow", Action: ["s3:ListBucket", "s3:GetObject", "s3:PutObject", "s3:DeleteObject"], Resource: ["arn:aws:s3:::\($b)", "arn:aws:s3:::\($b)/*"] },
    { Effect: "Allow", Action: "dynamodb:*", Resource: "arn:aws:dynamodb:\($r):\($a):table/traffic-ask*" },
    { Effect: "Allow", Action: "lambda:*", Resource: "arn:aws:lambda:\($r):\($a):function:traffic-ask-*" },
    { Effect: "Allow", Action: "logs:*", Resource: ["arn:aws:logs:\($r):\($a):log-group:/aws/lambda/traffic-ask-*", "arn:aws:logs:\($r):\($a):log-group:/aws/lambda/traffic-ask-*:*"] },
    { Effect: "Allow", Action: ["logs:DescribeLogGroups", "cloudwatch:DescribeAlarms", "cloudwatch:ListTagsForResource", "sns:ListTopics", "scheduler:ListSchedules", "ssm:DescribeParameters", "budgets:ViewBudget", "iam:ListRoles"], Resource: "*" },
    { Effect: "Allow", Action: "cloudwatch:*", Resource: "arn:aws:cloudwatch:\($r):\($a):alarm:traffic-ask-*" },
    { Effect: "Allow", Action: "sns:*", Resource: "arn:aws:sns:\($r):\($a):traffic-ask-*" },
    { Effect: "Allow", Action: "scheduler:*", Resource: "arn:aws:scheduler:\($r):\($a):schedule/default/traffic-ask-*" },
    { Effect: "Allow", Action: "ssm:*", Resource: "arn:aws:ssm:\($r):\($a):parameter/traffic-ask/*" },
    { Effect: "Allow", Action: "budgets:*", Resource: "arn:aws:budgets::\($a):budget/traffic-ask*" },
    { Effect: "Allow", Action: ["iam:GetRole", "iam:CreateRole", "iam:DeleteRole", "iam:UpdateRole", "iam:TagRole", "iam:UntagRole", "iam:ListRolePolicies", "iam:ListAttachedRolePolicies", "iam:GetRolePolicy", "iam:PutRolePolicy", "iam:DeleteRolePolicy", "iam:PassRole", "iam:ListInstanceProfilesForRole", "iam:UpdateAssumeRolePolicy"],
      Resource: ["arn:aws:iam::\($a):role/traffic-ask-api", "arn:aws:iam::\($a):role/traffic-ask-ingest", "arn:aws:iam::\($a):role/traffic-ask-scheduler"] }
  ]
}')

if aws iam get-role --role-name "$ROLE" >/dev/null 2>&1; then
  aws iam update-assume-role-policy --role-name "$ROLE" --policy-document "$trust"
  role_arn="arn:aws:iam::${account}:role/${ROLE}"
  say "Updated role $ROLE"
else
  role_arn=$(aws iam create-role --role-name "$ROLE" --assume-role-policy-document "$trust" --output json | jq -r .Role.Arn)
  say "Created role $ROLE"
fi
aws iam put-role-policy --role-name "$ROLE" --policy-name traffic-ask-deploy --policy-document "$policy"

say ""
say "Add these as GitHub repository secrets (Settings > Secrets and variables > Actions):"
say "AWS_DEPLOY_ROLE=${role_arn}"
say "TF_STATE_BUCKET=${bucket}"
