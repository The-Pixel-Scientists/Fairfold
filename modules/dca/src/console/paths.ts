// SPDX-License-Identifier: AGPL-3.0-or-later

export const ACTIVITIES_PATH = '/activities';
export const NEW_PROJECT_PATH = '/activities/projects/new';
export const BUYING_PATH = '/activities/buying';
export const NEW_PURCHASE_PATH = '/activities/buying/new';
export const CONTRACTS_PATH = '/activities/contracts';
export const NEW_CONTRACT_PATH = '/activities/contracts/new';
export const SUPPORT_PATH = '/activities/support';
export const REPORT_PATH = '/activities/report';
export const SETTINGS_PATH = '/activities/settings';

export const projectPath = (projectId: string) => `${ACTIVITIES_PATH}/projects/${projectId}`;
export const changeProjectPath = (projectId: string) => `${projectPath(projectId)}/change`;
export const purchasePath = (purchaseId: string) => `${BUYING_PATH}/${purchaseId}`;
export const changePurchasePath = (purchaseId: string) => `${purchasePath(purchaseId)}/change`;
export const contractPath = (contractId: string) => `${CONTRACTS_PATH}/${contractId}`;
export const changeContractPath = (contractId: string) => `${contractPath(contractId)}/change`;
