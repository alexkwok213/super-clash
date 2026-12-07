use crate::{
    config::{
        Config, IVerge,
        network_routes::{
            NetworkRule, NetworkSelector, NetworkTarget, RouteAdapter, inherited_rules, list_route_adapters,
        },
        snapshot::{capture_files, restore_files},
    },
    constants::files,
    core::{CoreManager, handle::Handle, manager::RunningMode, proxy_control},
    utils::{
        application_inventory::{
            ApplicationLinks, application_catalog, application_key, replace_directory, running_applications,
        },
        dirs,
    },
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
            || selectors.iter().all(|selector| matches!(
                selector,
                NetworkSelector::Application(_) | NetworkSelector::ApplicationGroup(_)
            )),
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
    let catalog = if selectors.iter().any(|selector| {
        matches!(
            selector,
            NetworkSelector::Application(_) | NetworkSelector::ApplicationGroup(_)
        )
    }) {
        application_catalog().await.ok()
    } else {
        None
    };
    let identity = |selector: &NetworkSelector| match (&catalog, selector) {
        (Some(catalog), NetworkSelector::Application(path)) => {
            NetworkSelector::Application(replace_directory(path, &catalog.path_aliases))
        }
        (Some(catalog), NetworkSelector::ApplicationGroup(path)) => {
            NetworkSelector::ApplicationGroup(replace_directory(path, &catalog.path_aliases))
        }
        _ => selector.clone(),
    };
    update_network_config(|config| {
        let rules = config.network_rules.get_or_insert_default();
        for selector in selectors {
            let key = identity(&selector);
            rules.retain(|rule| !identity(&rule.selector).matches(&key));
            if let Some(target) = &target {
                rules.push(NetworkRule {
                    selector,
                    target: target.clone(),
                    fallbacks: fallbacks.clone(),
                });
            }
        }
        rules.clone()
    })
    .await
}

pub(crate) async fn update_application_links(
    links: ApplicationLinks,
    reset: Option<String>,
) -> Result<ApplicationLinks> {
    let catalog = application_catalog().await.ok();
    let identity = |path: &str| match &catalog {
        Some(catalog) => application_key(&replace_directory(path, &catalog.path_aliases)),
        None => application_key(path),
    };
    update_network_config(|config| {
        config.application_links = std::mem::take(&mut config.application_links)
            .into_iter()
            .chain(links)
            .map(|(path, target)| (identity(&path), target.as_deref().map(identity)))
            .collect();
        if let Some(path) = reset {
            config.application_links.remove(&identity(&path));
        }
        config.application_links.clone()
    })
    .await
}

async fn update_network_config<T>(edit: impl FnOnce(&mut IVerge) -> T) -> Result<T> {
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
    let updated = verge.edit_draft(edit);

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
    Ok(updated)
}

pub(crate) async fn monitor_adapters() {
    let mut previous: Option<Vec<RouteAdapter>> = None;
    let mut inherited = Vec::new();
    let mut timer = tokio::time::interval(Duration::from_secs(2));
    timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    while !Handle::global().is_exiting() {
        timer.tick().await;
        if let Err(error) = reconcile_adapters(&mut previous).await {
            tracing::debug!(%error, "could not refresh network adapter rules");
        }
        if cfg!(windows)
            && let Err(error) = reconcile_application_groups(&mut inherited).await
        {
            tracing::debug!(%error, "could not refresh application group rules");
        }
    }
}

async fn reconcile_application_groups(previous: &mut Vec<NetworkRule>) -> Result<()> {
    let verge = Config::verge().await.data_arc();
    let rules = verge.network_rules.as_deref().unwrap_or_default();
    if matches!(*CoreManager::global().get_running_mode(), RunningMode::NotRunning)
        || !rules
            .iter()
            .any(|rule| matches!(rule.selector, NetworkSelector::ApplicationGroup(_)))
    {
        previous.clear();
        return Ok(());
    }
    let snapshot = running_applications().await?;
    let catalog = application_catalog().await?;
    let groups = catalog.members(&snapshot);
    let current = inherited_rules(rules, &groups, &verge.application_links, &catalog.path_aliases);
    if *previous != current {
        let write = Config::try_lock_config_write()?;
        reload_rules(&write).await?;
        *previous = current;
    }
    Ok(())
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
    reload_rules(&write).await?;
    *previous = Some(current);
    Ok(())
}

async fn reload_rules(write: &MutexGuard<'_, ()>) -> Result<()> {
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
