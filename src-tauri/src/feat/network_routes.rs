use crate::{
    config::{
        Config,
        network_routes::{NetworkRule, NetworkSelector, NetworkTarget, RouteAdapter, list_route_adapters},
        snapshot::{capture_files, restore_files},
    },
    constants::files,
    core::{CoreManager, handle::Handle, manager::RunningMode, proxy_control},
    utils::dirs,
};
use anyhow::{Result, ensure};
use clash_verge_draft::DraftTransaction;
use std::time::Duration;
use tokio::sync::MutexGuard;

pub(crate) async fn set_network_rule(
    selector: NetworkSelector,
    target: Option<NetworkTarget>,
    fallbacks: Option<Vec<NetworkTarget>>,
) -> Result<Vec<NetworkRule>> {
    set_network_rules(vec![selector], target, fallbacks).await
}

pub(crate) async fn set_network_rules(
    selectors: Vec<NetworkSelector>,
    target: Option<NetworkTarget>,
    fallbacks: Option<Vec<NetworkTarget>>,
) -> Result<Vec<NetworkRule>> {
    let selectors = selectors
        .into_iter()
        .map(NetworkSelector::normalized)
        .collect::<Result<Vec<_>>>()?;
    ensure!(
        fallbacks.is_none()
            || selectors
                .iter()
                .all(|selector| matches!(selector, NetworkSelector::Application(_))),
        "Only applications support ordered fallback routes"
    );
    if selectors
        .iter()
        .any(|selector| matches!(selector, NetworkSelector::Group { .. }))
    {
        ensure!(
            matches!(target, None | Some(NetworkTarget::Smart(_))),
            "Groups only accept automatic routing"
        );
    }
    if let Some(NetworkTarget::Smart(policy)) = target.as_ref() {
        ensure!(fallbacks.is_none(), "Automatic routes cannot have fallback routes");
        ensure!(
            matches!(policy.region.as_str(), "any" | "noHk")
                || (policy.region.len() == 2 && policy.region.bytes().all(|b| b.is_ascii_lowercase())),
            "Select a valid region"
        );
        if policy.probe == crate::config::smart_routes::SmartProbe::Website {
            ensure!(
                selectors
                    .iter()
                    .all(|selector| matches!(selector, NetworkSelector::Website(domain) if domain.contains('.'))),
                "Select a website domain to test"
            );
        }
    }
    ensure!(
        !fallbacks.iter().flatten().any(|t| matches!(t, NetworkTarget::Smart(_))),
        "Automatic routes cannot be used as fallbacks"
    );
    let write = Config::lock_config_write().await;
    let manager = CoreManager::global();
    let update = manager.claim_config_update(&write)?;
    let verge = Config::verge().await;
    let runtime = Config::runtime().await;
    let active = !matches!(*manager.get_running_mode(), RunningMode::NotRunning);
    let transaction = DraftTransaction::begin(vec![&verge, &runtime])?;
    let mut paths = vec![dirs::verge_path()?];
    if active {
        paths.push(dirs::app_home_dir()?.join(files::RUNTIME_CONFIG));
    }
    let snapshots = capture_files(&paths).await?;
    let mut rules = verge.data_arc().network_rules.to_owned().unwrap_or_default();
    for selector in selectors {
        rules.retain(|rule| !rule.selector.matches(&selector));
        if let Some(target) = &target {
            rules.push(NetworkRule {
                selector,
                target: target.clone(),
                fallbacks: fallbacks.clone(),
            });
        }
    }
    verge.edit_draft(|draft| draft.network_rules = Some(rules.clone()));

    let result = async {
        verge.latest_arc().save_file().await?;
        if active {
            manager.reload_network_rules(&update).await?;
        }
        Ok(())
    }
    .await;

    if let Err(error) = result {
        transaction.rollback();
        return match restore_files(&snapshots).await {
            Ok(()) => Err(error),
            Err(rollback_error) => Err(proxy_control::rollback_failure(error, rollback_error)),
        };
    }
    transaction.commit();
    Handle::refresh_verge();
    if active {
        Handle::refresh_clash();
    }
    drop(update);
    drop(write);
    Ok(rules)
}

pub(crate) async fn monitor_adapters() {
    let mut previous: Option<Vec<RouteAdapter>> = None;
    let mut timer = tokio::time::interval(Duration::from_secs(2));
    timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    while !Handle::global().is_exiting() {
        timer.tick().await;
        if let Err(error) = reconcile_adapters(&mut previous).await {
            tracing::debug!(%error, "could not refresh network adapter rules");
        }
    }
}

async fn reconcile_adapters(previous: &mut Option<Vec<RouteAdapter>>) -> Result<()> {
    let verge = Config::verge().await.data_arc();
    if matches!(*CoreManager::global().get_running_mode(), RunningMode::NotRunning) {
        *previous = None;
        return Ok(());
    }
    let rules = verge.network_rules.as_deref().unwrap_or_default();
    let ids: std::collections::HashSet<_> = rules
        .iter()
        .flat_map(NetworkRule::targets)
        .filter_map(|target| match target {
            NetworkTarget::Adapter(id) => Some(id.as_str()),
            _ => None,
        })
        .collect();
    if ids.is_empty() {
        *previous = None;
        return Ok(());
    }
    let current: Vec<_> = list_route_adapters()?
        .into_iter()
        .filter(|adapter| ids.contains(adapter.id.as_str()))
        .collect();
    if previous.as_ref() == Some(&current) {
        return Ok(());
    }

    let write = Config::try_lock_config_write()?;
    reload_adapters(&write).await?;
    *previous = Some(current);
    Ok(())
}

async fn reload_adapters(write: &MutexGuard<'_, ()>) -> Result<()> {
    let manager = CoreManager::global();
    let update = manager.claim_config_update(write)?;
    let runtime = Config::runtime().await;
    let transaction = DraftTransaction::begin(vec![&runtime])?;
    let snapshots = capture_files(&[dirs::app_home_dir()?.join(files::RUNTIME_CONFIG)]).await?;
    if let Err(error) = manager.reload_network_rules(&update).await {
        transaction.rollback();
        return match restore_files(&snapshots).await {
            Ok(()) => Err(error),
            Err(rollback_error) => Err(proxy_control::rollback_failure(error, rollback_error)),
        };
    }
    transaction.commit();
    Handle::refresh_clash();
    Ok(())
}
